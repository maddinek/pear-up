// Startup self-healing and proactive health watchdog for Pear Up.
//
// Runs once after a short settle delay (15 s) so login stays responsive and
// zero recurring timers run at rest. Completely unprivileged: never calls
// pkexec or touches /etc, and rate-limits every action and notification to at
// most once per session per issue (surviving lock/unlock enable/disable cycles).
//
// Guardrail: this module NEVER reads or modifies
// org.gnome.desktop.peripherals.touchpad natural-scroll.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    applyDesktopTarget,
    binarySupportsUnscaledAsync,
    desiredElectronFlags,
    discoverElectronScrollTargets,
    inspectDesktopScroll,
} from './electronScroll.js';

export const SELF_HEAL_KEY = 'self-heal-enabled';

const SETTLE_DELAY_SEC = 15;
const MIN_FREE_HOME_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB
// ExtensionState.OUT_OF_DATE across GNOME 45–51.
const EXTENSION_STATE_OUT_OF_DATE = 4;

const HELPER_UUIDS = [
    'rounded-window-corners@fxgn',
    'Vitals@CoreCoding.com',
    'dash-to-dock@micxgx.gmail.com',
    'blur-my-shell@aunetx',
    'compiz-alike-magic-lamp-effect@hermes83.github.com',
];

const BROWSER_SCROLL_COMMENT = '# Pear Up: touchpad scrolling at macOS’s or GNOME’s scale (Keyboard → Trackpad)';
const BROWSER_SCROLL_OLD_COMMENT = '# Pear Up: touchpad scrolling as far as in GNOME’s apps (Keyboard → Trackpad)';
const BROWSER_SCROLL_FLAG = /^--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor\/([0-9.]+)$/m;
const FOREIGN_ENABLE_FEATURES = /^\s*--enable-features[=\s]/m;

// Module-level session memory: lock/unlock recreates the extension instance,
// so keeping handled/notified keys here guarantees each issue is acted on or
// notified at most once per login session.
const sessionHandled = new Set();

function readTextOrNull(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(bytes) : null;
    } catch {
        return null;
    }
}

function shellMajorVersion() {
    const major = parseInt(Config.PACKAGE_VERSION, 10);
    return Number.isFinite(major) && major > 0 ? String(major) : null;
}

function metadataSupportsMajor(metadata, major) {
    const versions = metadata?.['shell-version'];
    if (!Array.isArray(versions))
        return true;
    const prefix = `${major}.`;
    return versions.some(v => {
        const s = String(v);
        return s === major || s.startsWith(prefix);
    });
}

function parseMemTotalKb(text) {
    if (typeof text !== 'string')
        return 0;
    const match = text.match(/^MemTotal:\s+(\d+)\s+kB/m);
    return match ? Number(match[1]) : 0;
}

function parseDiskSwapKb(text) {
    if (typeof text !== 'string')
        return 0;
    let total = 0;
    const lines = text.split('\n');
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line)
            continue;
        const fields = line.split(/\s+/);
        const filename = fields[0];
        const sizeKb = Number(fields[2]);
        if (!filename || filename.startsWith('/dev/zram') || !Number.isFinite(sizeKb))
            continue;
        total += sizeKb;
    }
    return total;
}

function lookupSettings(schemaId) {
    const source = Gio.SettingsSchemaSource.get_default();
    const schema = source?.lookup(schemaId, true);
    return schema ? new Gio.Settings({ settings_schema: schema }) : null;
}

function callSystemDbusString(dest, path, iface, method, cancellable) {
    return new Promise(resolve => {
        try {
            Gio.DBus.system.call(
                dest, path, iface, method,
                null, new GLib.VariantType('(s)'),
                Gio.DBusCallFlags.NONE, 3000, cancellable,
                (conn, res) => {
                    try {
                        const out = conn.call_finish(res).deepUnpack()[0];
                        resolve(typeof out === 'string' ? out : null);
                    } catch {
                        resolve(null);
                    }
                });
        } catch {
            resolve(null);
        }
    });
}

function queryFreeBytes(path, cancellable) {
    return new Promise(resolve => {
        try {
            Gio.File.new_for_path(path).query_filesystem_info_async(
                'filesystem::free', GLib.PRIORITY_DEFAULT_IDLE, cancellable,
                (file, res) => {
                    try {
                        const info = file.query_filesystem_info_finish(res);
                        resolve(info.has_attribute('filesystem::free')
                            ? info.get_attribute_uint64('filesystem::free')
                            : null);
                    } catch {
                        resolve(null);
                    }
                });
        } catch {
            resolve(null);
        }
    });
}

function notifyOnce(issueKey, title, body) {
    if (sessionHandled.has(issueKey))
        return;
    sessionHandled.add(issueKey);
    Main.notify(title, body);
}

export class SelfHeal {
    constructor(extensionUuid, settings) {
        this._uuid = extensionUuid;
        this._settings = settings;
        this._timeoutId = 0;
        this._cancellable = null;
        this.sync();
    }

    sync() {
        if (!this._settings)
            return;
        if (this._settings.get_boolean(SELF_HEAL_KEY)) {
            this._schedule();
        } else {
            this._cancel();
        }
    }

    destroy() {
        this._cancel();
        this._settings = null;
    }

    _schedule() {
        if (this._timeoutId || this._cancellable)
            return;
        this._timeoutId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT_IDLE, SETTLE_DELAY_SEC, () => {
                this._timeoutId = 0;
                this._run();
                return GLib.SOURCE_REMOVE;
            });
    }

    _cancel() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
    }

    async _run() {
        if (!this._settings || !this._settings.get_boolean(SELF_HEAL_KEY))
            return;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        try {
            this._reconcileUserConfigs();
            await this._reconcileScrollConfigs(GLib.get_user_config_dir(), cancellable);
            await this._healHelperExtensions(cancellable);
            await this._checkPowerAndDisk(cancellable);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`[${this._uuid}] self-heal pass failed:`, e.message);
        } finally {
            if (this._cancellable === cancellable)
                this._cancellable = null;
        }
    }

    // 1. Helper extension auto-heal: for enabled helpers that are out-of-date
    // or version-mismatched for the running GNOME Shell major version, request
    // a remote update via org.gnome.Shell.Extensions.InstallRemoteExtension and
    // re-enable them. Rate-limited to once per session per UUID.
    async _healHelperExtensions(cancellable) {
        const major = shellMajorVersion();
        if (!major)
            return;

        const shellSettings = lookupSettings('org.gnome.shell');
        const enabledList = shellSettings?.get_strv('enabled-extensions') ?? [];
        const disabledList = shellSettings?.get_strv('disabled-extensions') ?? [];
        const manager = Main.extensionManager;
        if (!manager)
            return;

        for (const uuid of HELPER_UUIDS) {
            if (cancellable.is_cancelled())
                return;
            const ext = manager.lookup?.(uuid);
            if (!ext)
                continue;
            const wantedEnabled = enabledList.includes(uuid) && !disabledList.includes(uuid);
            if (!wantedEnabled && ext.state !== EXTENSION_STATE_OUT_OF_DATE)
                continue;

            const mismatched = ext.state === EXTENSION_STATE_OUT_OF_DATE ||
                !metadataSupportsMajor(ext.metadata, major);
            if (!mismatched)
                continue;

            const key = `ext-heal:${uuid}`;
            if (sessionHandled.has(key))
                continue;
            sessionHandled.add(key);

            console.log(`[${this._uuid}] Self-heal: requesting update for ${uuid} on GNOME ${major}`);
            try {
                await new Promise((resolve, reject) => {
                    Gio.DBus.session.call(
                        'org.gnome.Shell.Extensions', '/org/gnome/Shell/Extensions',
                        'org.gnome.Shell.Extensions', 'InstallRemoteExtension',
                        new GLib.Variant('(s)', [uuid]), new GLib.VariantType('(s)'),
                        Gio.DBusCallFlags.NONE, 30000, cancellable,
                        (conn, res) => {
                            try {
                                resolve(conn.call_finish(res).deepUnpack()[0]);
                            } catch (e) {
                                reject(e);
                            }
                        });
                });
                if (!cancellable.is_cancelled())
                    manager.enableExtension?.(uuid);
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
                console.warn(`[${this._uuid}] Self-heal update for ${uuid} failed:`, e.message);
            }
        }
    }

    // 2. User-space config reconciliation: Ptyxis clipboard/zoom shortcuts,
    // screensaver fallback, and Brave Flatpak/native smooth-scroll flag sync.
    // NEVER touches org.gnome.desktop.peripherals.touchpad natural-scroll.
    _reconcileUserConfigs() {
        if (sessionHandled.has('reconcile-user-configs'))
            return;
        sessionHandled.add('reconcile-user-configs');

        const configDir = GLib.get_user_config_dir();
        const luaPath = GLib.build_filenamev([configDir, 'libinput', 'plugins', '10-pear-up-macos-keys.lua']);
        const luaText = readTextOrNull(luaPath);

        if (luaText && luaText.includes('Pear Up')) {
            const insertCopy = /^local INSERT_COPY = true$/m.test(luaText);
            const shortcuts = /^local SHORTCUTS = true$/m.test(luaText);
            const keysMatch = luaText.match(/^local SHORTCUT_KEYS = "([A-Za-z0-9_ ]*)"$/m);
            const keyTokens = new Set((keysMatch?.[1] ?? '').split(/\s+/).filter(Boolean));

            if (shortcuts) {
                const ptyxis = lookupSettings('org.gnome.Ptyxis.Shortcuts');
                if (ptyxis) {
                    if (insertCopy && keyTokens.has('C'))
                        this._ensurePipeAccel(ptyxis, 'copy-clipboard', '<ctrl>Insert', '<ctrl><shift>c|<ctrl>Insert');
                    if (insertCopy && keyTokens.has('V'))
                        this._ensurePipeAccel(ptyxis, 'paste-clipboard', '<ctrl>v', '<ctrl><shift>v|<ctrl>v', '<shift>Insert');
                    if (keyTokens.has('EQUAL'))
                        this._ensurePipeAccel(ptyxis, 'zoom-in', '<ctrl>equal', '<ctrl>plus|<ctrl>equal');
                }
                if (insertCopy)
                    this._reconcileIdeKeybindings(configDir, keyTokens);
            }

            if (shortcuts && keyTokens.has('L')) {
                const mediaKeys = lookupSettings('org.gnome.settings-daemon.plugins.media-keys');
                if (mediaKeys && mediaKeys.settings_schema.has_key('screensaver')) {
                    const current = mediaKeys.get_strv('screensaver');
                    if (!current.includes('<Super><Control>q'))
                        mediaKeys.set_strv('screensaver', [...current, '<Super><Control>q']);
                }
            }
        }

        this._syncBraveSmoothScroll(configDir);
    }

    _ensurePipeAccel(settings, key, token, defaultPair, legacyToken = null) {
        if (!settings.settings_schema.has_key(key))
            return;
        const current = settings.get_string(key) ?? '';
        const rawParts = current ? current.split('|') : [];
        const parts = legacyToken ? rawParts.filter(p => p !== legacyToken) : rawParts;
        const hadLegacy = parts.length !== rawParts.length;
        if (parts.includes(token)) {
            if (hadLegacy)
                settings.set_string(key, parts.join('|'));
            return;
        }
        const cleaned = parts.join('|');
        const next = cleaned ? `${cleaned}|${token}` : defaultPair;
        settings.set_string(key, next);
    }

    _reconcileIdeKeybindings(configDir, keyTokens) {
        const rules = [
            ['C', { key: 'ctrl+insert', command: 'workbench.action.terminal.copySelection', when: 'terminalFocus && terminalTextSelected' }],
            ['C', { key: 'ctrl+insert', command: 'filesExplorer.copy', when: 'filesExplorerFocus && !inputFocus' }],
            ['V', { key: 'ctrl+v', command: 'workbench.action.terminal.paste', when: 'terminalFocus' }],
        ].filter(([letter]) => keyTokens.has(letter)).map(([, rule]) => rule);
        if (rules.length === 0)
            return;

        for (const ide of ['Cursor', 'Antigravity IDE', 'Code']) {
            const ideRoot = GLib.build_filenamev([configDir, ide]);
            if (!GLib.file_test(ideRoot, GLib.FileTest.IS_DIR))
                continue;
            const kbPath = GLib.build_filenamev([ideRoot, 'User', 'keybindings.json']);
            try {
                const raw = readTextOrNull(kbPath);
                let parsed = [];
                if (raw !== null) {
                    const stripped = raw.replace(/^\s*\/\/.*$/gm, '').trim();
                    parsed = stripped === '' ? [] : JSON.parse(stripped);
                    if (!Array.isArray(parsed))
                        continue;
                }
                const next = [...parsed];
                for (const rule of rules) {
                    const exists = next.some(item => item && typeof item === 'object' &&
                        item.key === rule.key && item.command === rule.command && item.when === rule.when);
                    if (!exists)
                        next.push({ ...rule });
                }
                if (JSON.stringify(next) === JSON.stringify(parsed))
                    continue;
                const userDir = GLib.path_get_dirname(kbPath);
                if (GLib.mkdir_with_parents(userDir, 0o755) !== 0)
                    continue;
                Gio.File.new_for_path(kbPath).replace_contents(
                    new TextEncoder().encode(`${JSON.stringify(next, null, 4)}\n`),
                    null, false, Gio.FileCreateFlags.NONE, null);
            } catch (e) {
                console.warn(`[${this._uuid}] Self-heal failed updating ${ide} keybindings:`, e.message);
            }
        }
    }

    _syncBraveSmoothScroll(configDir) {
        const home = GLib.get_home_dir();
        const flatpakPath = GLib.build_filenamev([home, '.var', 'app', 'com.brave.Browser', 'config', 'brave-flags.conf']);
        const nativePath = GLib.build_filenamev([configDir, 'brave-flags.conf']);

        const hasFlatpak = GLib.file_test(flatpakPath, GLib.FileTest.IS_REGULAR) ||
            GLib.file_test(GLib.build_filenamev([home, '.var', 'app', 'com.brave.Browser']), GLib.FileTest.IS_DIR);
        const hasNative = GLib.file_test(nativePath, GLib.FileTest.IS_REGULAR) ||
            GLib.file_test(GLib.build_filenamev([configDir, 'BraveSoftware']), GLib.FileTest.IS_DIR) ||
            GLib.file_test('/usr/bin/brave-browser', GLib.FileTest.EXISTS);

        if (!hasFlatpak || !hasNative)
            return;

        const inspect = path => {
            const text = readTextOrNull(path);
            if (text === null)
                return { exists: false, text: null, factor: null, foreign: false, mtime: 0 };
            const match = text.match(BROWSER_SCROLL_FLAG);
            let mtime = 0;
            try {
                const info = Gio.File.new_for_path(path).query_info(
                    'time::modified', Gio.FileQueryInfoFlags.NONE, null);
                mtime = info.get_attribute_uint64('time::modified');
            } catch {
                // Ignore mtime failure; 0 is safe fallback.
            }
            if (match)
                return { exists: true, text, factor: match[1], foreign: false, mtime };
            return { exists: true, text, factor: null, foreign: FOREIGN_ENABLE_FEATURES.test(text), mtime };
        };

        const f = inspect(flatpakPath);
        const n = inspect(nativePath);
        if (f.factor === null && n.factor === null)
            return;
        if (f.factor === n.factor)
            return;

        let srcFactor;
        let dstPath;
        if (f.factor !== null && n.factor === null) {
            if (n.foreign)
                return;
            srcFactor = f.factor;
            dstPath = nativePath;
        } else if (n.factor !== null && f.factor === null) {
            if (f.foreign)
                return;
            srcFactor = n.factor;
            dstPath = flatpakPath;
        } else if (f.mtime >= n.mtime) {
            srcFactor = f.factor;
            dstPath = nativePath;
        } else {
            srcFactor = n.factor;
            dstPath = flatpakPath;
        }

        try {
            const existing = readTextOrNull(dstPath);
            const lines = existing === null ? [] : existing.split('\n');
            const isOurs = line => line === BROWSER_SCROLL_COMMENT || line === BROWSER_SCROLL_OLD_COMMENT ||
                new RegExp(BROWSER_SCROLL_FLAG.source).test(line);
            const kept = lines.filter(line => !isOurs(line));
            while (kept.length > 0 && kept[kept.length - 1] === '')
                kept.pop();
            kept.push(BROWSER_SCROLL_COMMENT,
                `--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/${srcFactor}`);
            const dir = GLib.path_get_dirname(dstPath);
            if (GLib.mkdir_with_parents(dir, 0o755) !== 0)
                return;
            Gio.File.new_for_path(dstPath).replace_contents(
                new TextEncoder().encode(`${kept.join('\n')}\n`),
                null, false, Gio.FileCreateFlags.NONE, null);
        } catch (e) {
            console.warn(`[${this._uuid}] Self-heal failed syncing Brave flags:`, e.message);
        }
    }

    // Reconciles Firefox user.js touchpad momentum multiplier against the
    // active scroll acceleration plugin speed/engine, and keeps browser and
    // Electron desktop/autostart scroll flags aligned (promoting Electron apps
    // automatically when an update ships WaylandUnscaledTouchpadScrolling, or
    // restoring --ozone-platform=x11 if 1Password rewrites its autostart file).
    async _reconcileScrollConfigs(configDir, cancellable) {
        if (sessionHandled.has('reconcile-scroll-configs'))
            return;
        sessionHandled.add('reconcile-scroll-configs');

        const home = GLib.get_home_dir();
        const scrollLuaPath = GLib.build_filenamev([configDir, 'libinput', 'plugins', '10-pear-up-scroll-acceleration.lua']);
        const scrollLua = readTextOrNull(scrollLuaPath);
        let scrollLevel = 1;
        if (scrollLua && scrollLua.includes('Pear Up')) {
            if (/^local ENGINE = true$/m.test(scrollLua)) {
                scrollLevel = 0.34;
            } else {
                const m = scrollLua.match(/^local SPEED = ([0-9.]+)$/m);
                const parsed = m ? Number(m[1]) : NaN;
                if (Number.isFinite(parsed) && parsed > 0)
                    scrollLevel = parsed;
            }
        }
        const macScale = Math.round(8.8 / (10.5 * scrollLevel) * 100) / 100;

        this._reconcileFirefoxMultiplier(home, (macScale * 10).toFixed(1));

        const mtimeOf = path => {
            try {
                const info = Gio.File.new_for_path(path).query_info(
                    'time::modified', Gio.FileQueryInfoFlags.NONE, null);
                return info.get_attribute_uint64('time::modified');
            } catch {
                return 0;
            }
        };

        let bestFactor = null;
        let bestMtime = -1;
        let anyManaged = false;

        const flagPaths = [
            GLib.build_filenamev([home, '.var', 'app', 'com.brave.Browser', 'config', 'brave-flags.conf']),
            GLib.build_filenamev([configDir, 'brave-flags.conf']),
            GLib.build_filenamev([home, '.var', 'app', 'org.chromium.Chromium', 'config', 'chromium-flags.conf']),
            GLib.build_filenamev([home, '.var', 'app', 'com.google.Chrome', 'config', 'chrome-flags.conf']),
        ];
        for (const p of flagPaths) {
            const text = readTextOrNull(p);
            const m = text?.match(BROWSER_SCROLL_FLAG);
            if (!m)
                continue;
            const f = Number(m[1]);
            if (!Number.isFinite(f))
                continue;
            anyManaged = true;
            const mt = mtimeOf(p);
            if (mt >= bestMtime) {
                bestMtime = mt;
                bestFactor = f;
            }
        }

        const appsDir = GLib.build_filenamev([home, '.local', 'share', 'applications']);
        const browserDesktops = [
            { path: GLib.build_filenamev([appsDir, 'chatgpt.desktop']), seedFrom: null },
            {
                path: GLib.build_filenamev([appsDir, 'com.brave.Browser.desktop']),
                seedFrom: GLib.file_test('/usr/share/applications/com.brave.Browser.desktop', GLib.FileTest.IS_REGULAR)
                    ? '/usr/share/applications/com.brave.Browser.desktop' : null,
            },
            {
                path: GLib.build_filenamev([appsDir, 'brave-browser.desktop']),
                seedFrom: GLib.file_test('/usr/share/applications/brave-browser.desktop', GLib.FileTest.IS_REGULAR)
                    ? '/usr/share/applications/brave-browser.desktop' : null,
            },
        ].filter(t => GLib.file_test(t.path, GLib.FileTest.IS_REGULAR) || t.seedFrom !== null);

        const electronTargets = discoverElectronScrollTargets(home);
        for (const t of [...browserDesktops, ...electronTargets]) {
            const info = inspectDesktopScroll(readTextOrNull(t.path));
            if (!info.managed)
                continue;
            anyManaged = true;
            if (info.factor !== null && Number.isFinite(info.factor)) {
                const mt = mtimeOf(t.path);
                if (mt >= bestMtime) {
                    bestMtime = mt;
                    bestFactor = info.factor;
                }
            }
        }

        if (!anyManaged && bestFactor === null)
            return;

        const factor = bestFactor ?? macScale;
        const browserFlag = `--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/${factor}`;
        for (const t of browserDesktops) {
            try {
                applyDesktopTarget(t, browserFlag);
            } catch (e) {
                console.warn(`[${this._uuid}] Self-heal failed updating ${t.path}:`, e.message);
            }
        }

        for (const t of electronTargets) {
            if (cancellable.is_cancelled())
                return;
            try {
                const supports = await binarySupportsUnscaledAsync(
                    t.binaryPath, home, t.appImageInnerBin, cancellable);
                if (cancellable.is_cancelled())
                    return;
                applyDesktopTarget(t, desiredElectronFlags(supports, factor), { stripOzone: true });
            } catch (e) {
                console.warn(`[${this._uuid}] Self-heal failed updating ${t.path}:`, e.message);
            }
        }
    }

    _reconcileFirefoxMultiplier(home, expectedMultiplier) {
        const firefoxRoots = [
            ['.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'],
            ['.var', 'app', 'org.mozilla.firefox', 'config', 'mozilla', 'firefox'],
            ['.mozilla', 'firefox'],
            ['.config', 'mozilla', 'firefox'],
        ];
        const beginLine = '// Pear Up: macOS momentum (Keyboard → Trackpad). Switch it off there to remove these lines.';
        const endLine = '// Pear Up: end of macOS momentum';
        const multPrefix = 'user_pref("apz.gtk.pangesture.pixel_delta_mode_multiplier", ';
        const desiredLine = `${multPrefix}"${expectedMultiplier}");`;

        for (const parts of firefoxRoots) {
            const dir = GLib.build_filenamev([home, ...parts]);
            const keyFile = new GLib.KeyFile();
            try {
                keyFile.load_from_file(GLib.build_filenamev([dir, 'profiles.ini']), GLib.KeyFileFlags.NONE);
            } catch {
                continue;
            }
            for (const group of keyFile.get_groups()[0]) {
                if (!group.startsWith('Profile'))
                    continue;
                let relPath;
                try {
                    relPath = keyFile.get_string(group, 'Path');
                } catch {
                    continue;
                }
                let isRelative = true;
                try {
                    isRelative = keyFile.get_string(group, 'IsRelative') !== '0';
                } catch {
                    // Default is relative.
                }
                const profileDir = isRelative ? GLib.build_filenamev([dir, relPath]) : relPath;
                const userJsPath = GLib.build_filenamev([profileDir, 'user.js']);
                const text = readTextOrNull(userJsPath);
                if (!text)
                    continue;
                const lines = text.split('\n');
                const b = lines.indexOf(beginLine);
                const e = b < 0 ? -1 : lines.indexOf(endLine, b);
                if (b < 0 || e < 0)
                    continue;
                let changed = false;
                for (let i = b + 1; i < e; i++) {
                    if (lines[i].startsWith(multPrefix) && lines[i] !== desiredLine) {
                        lines[i] = desiredLine;
                        changed = true;
                    }
                }
                if (!changed)
                    continue;
                try {
                    Gio.File.new_for_path(userJsPath).replace_contents(
                        new TextEncoder().encode(lines.join('\n')),
                        null, false, Gio.FileCreateFlags.NONE, null);
                } catch (err) {
                    console.warn(`[${this._uuid}] Self-heal failed updating ${userJsPath}:`, err.message);
                }
            }
        }
    }

    // 3. Proactive sleep, critical battery, and disk health watchdog.
    async _checkPowerAndDisk(cancellable) {
        const [criticalAction, canHibernate, canSuspendThenHibernate, homeFreeBytes] = await Promise.all([
            callSystemDbusString('org.freedesktop.UPower', '/org/freedesktop/UPower',
                'org.freedesktop.UPower', 'GetCriticalAction', cancellable),
            callSystemDbusString('org.freedesktop.login1', '/org/freedesktop/login1',
                'org.freedesktop.login1.Manager', 'CanHibernate', cancellable),
            callSystemDbusString('org.freedesktop.login1', '/org/freedesktop/login1',
                'org.freedesktop.login1.Manager', 'CanSuspendThenHibernate', cancellable),
            queryFreeBytes(GLib.get_home_dir(), cancellable),
        ]);

        if (cancellable.is_cancelled())
            return;

        const memTotalKb = parseMemTotalKb(readTextOrNull('/proc/meminfo'));
        const diskSwapKb = parseDiskSwapKb(readTextOrNull('/proc/swaps'));

        if (criticalAction === 'Sleep' && canHibernate !== 'yes') {
            notifyOnce(
                'watchdog:critical-sleep-no-hibernate',
                'Pear Up: Critical Battery Risk',
                'Critical battery action is Sleep without hibernation (risk of silent 0% power-off). ' +
                'Open Pear Up → General → On Battery to fix it.');
        }

        if (canSuspendThenHibernate === 'yes' && memTotalKb > 0 && diskSwapKb * 100 < memTotalKb * 95) {
            const swapGiB = (diskSwapKb / (1024 * 1024)).toFixed(1);
            const ramGiB = (memTotalKb / (1024 * 1024)).toFixed(1);
            notifyOnce(
                'watchdog:undersized-swap',
                'Pear Up: Undersized Swapfile',
                `Suspend-then-hibernate is enabled with ${swapGiB} GiB disk swap for ${ramGiB} GiB RAM. ` +
                'Open Pear Up → General → On Battery to review hibernation settings.');
        }

        if (typeof homeFreeBytes === 'number' && homeFreeBytes >= 0 && homeFreeBytes < MIN_FREE_HOME_BYTES) {
            const freeGiB = (homeFreeBytes / (1024 * 1024 * 1024)).toFixed(1);
            notifyOnce(
                'watchdog:low-disk-space',
                'Pear Up: Low Disk Space',
                `Only ${freeGiB} GiB free in your home directory (below 10 GiB).`);
        }
    }
}
