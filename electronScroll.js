// Shared browser & Electron smooth-scrolling target discovery, binary
// capability probing, and reversible .desktop / autostart Exec rewriting.
//
// Imported by both prefs.js and selfHeal.js, so this module uses ONLY Gio and
// GLib (never Gtk/Adw or St/Shell/Clutter) and never touches touchpad
// natural-scroll.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const SCROLL_EXEC_KEY = 'X-Pear-Up-Scroll-Exec';
export const SCROLL_SEEDED_KEY = 'X-Pear-Up-Seeded';
export const SCROLL_WMCLASS_KEY = 'X-Pear-Up-StartupWMClass';

export const WAYLAND_UNSCALED_FEATURE = 'WaylandUnscaledTouchpadScrolling';
const OWN_UNSCALED_RE = /\s+--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor\/([0-9.]+)(?=\s|$)/g;
const OWN_OZONE_RE = /\s+--ozone-platform=(?:x11|wayland)(?=\s|$)/g;
const EXTRACT_FACTOR_RE = /--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor\/([0-9.]+)(?=\s|$)/;
const FOREIGN_FEATURES_RE = /(?:^|\s)--enable-features[=\s]/;

export const ELECTRON_SCROLL_APPS = [
    {
        id: 'claude',
        name: 'Claude',
        desktops: ['com.anthropic.Claude.desktop'],
        binaries: ['.local/opt/claude-desktop/current/app/claude-desktop', '/opt/Claude/claude-desktop'],
    },
    {
        id: 'vesktop',
        name: 'Vesktop',
        desktops: ['dev.vencord.Vesktop.desktop'],
        systemDesktops: [
            '/var/lib/flatpak/exports/share/applications/dev.vencord.Vesktop.desktop',
            '.local/share/flatpak/exports/share/applications/dev.vencord.Vesktop.desktop',
        ],
        binaries: [
            '/var/lib/flatpak/app/dev.vencord.Vesktop/current/active/files/bin/vesktop/vesktop.bin',
            '.local/share/flatpak/app/dev.vencord.Vesktop/current/active/files/bin/vesktop/vesktop.bin',
        ],
    },
    {
        id: '1password',
        name: '1Password',
        desktops: ['com.onepassword.OnePassword.desktop', '1password.desktop'],
        systemDesktops: [
            '/usr/share/applications/com.onepassword.OnePassword.desktop',
            '/usr/share/applications/1password.desktop',
        ],
        autostarts: ['com.onepassword.OnePassword.desktop'],
        binaries: ['/opt/1Password/1password', '/usr/lib/opt/1Password/1password'],
        x11WmClass: 'com.onepassword.OnePassword',
    },
    {
        id: 'cursor',
        name: 'Cursor',
        desktops: ['cursor.desktop', 'cursor-url-handler.desktop'],
        systemDesktops: ['/usr/share/applications/cursor.desktop'],
        binaries: ['Applications/cursor.AppImage', '/usr/share/cursor/cursor'],
        appImageInnerBin: 'usr/bin/cursor',
    },
    {
        id: 'antigravity-app',
        name: 'Antigravity',
        desktops: ['antigravity-app.desktop'],
        binaries: ['.local/opt/antigravity-app/antigravity'],
        x11WmClass: 'antigravity',
    },
    {
        id: 'antigravity-ide',
        name: 'Antigravity IDE',
        desktops: ['antigravity-ide.desktop'],
        binaries: ['.local/opt/antigravity-ide/antigravity-ide'],
    },
];

function resolveHomeRel(home, relOrAbs) {
    return relOrAbs.startsWith('/') ? relOrAbs : GLib.build_filenamev([home, ...relOrAbs.split('/')]);
}

function readTextOrNull(path) {
    try {
        const [, bytes] = Gio.File.new_for_path(path).load_contents(null);
        return new TextDecoder().decode(bytes);
    } catch (e) {
        if ([Gio.IOErrorEnum.NOT_FOUND, Gio.IOErrorEnum.NOT_DIRECTORY]
            .some(code => e.matches?.(Gio.IOErrorEnum, code)))
            return null;
        throw e;
    }
}

function writeText(path, text) {
    const dir = GLib.path_get_dirname(path);
    if (GLib.mkdir_with_parents(dir, 0o755) !== 0)
        throw new Error(`${dir} cannot be created`);
    Gio.File.new_for_path(path).replace_contents(
        new TextEncoder().encode(text),
        null, false, Gio.FileCreateFlags.NONE, null);
}

function cacheFilePath(home) {
    const cacheRoot = home === GLib.get_home_dir()
        ? GLib.get_user_cache_dir()
        : GLib.build_filenamev([home, '.cache']);
    return GLib.build_filenamev([cacheRoot, 'pear-up', 'electron-scroll-cache.json']);
}

function loadCache(home) {
    try {
        const raw = readTextOrNull(cacheFilePath(home));
        if (!raw)
            return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function saveCache(home, cache) {
    try {
        writeText(cacheFilePath(home), `${JSON.stringify(cache, null, 2)}\n`);
    } catch {
        // Cache persistence is best-effort only.
    }
}

function statSignature(path) {
    try {
        // Follow symlinks (DEFAULT = NONE) so e.g. current -> 26.1120 invalidates when retargeted.
        const info = Gio.File.new_for_path(path).query_info(
            'standard::size,time::modified', Gio.FileQueryInfoFlags.NONE, null);
        const size = info.get_size();
        const mtime = info.get_attribute_uint64('time::modified');
        return `${size}:${mtime}`;
    } catch {
        return null;
    }
}

function buildProbeCommand(binPath, appImageInnerBin = null) {
    if (binPath.endsWith('.AppImage') && appImageInnerBin) {
        const script =
            'off="$("$1" --appimage-offset 2>/dev/null || true)"; ' +
            'if [ -n "$off" ] && command -v unsquashfs >/dev/null 2>&1; then ' +
            '  unsquashfs -o "$off" -cat "$1" "$2" 2>/dev/null | grep -Fq "$3"; ' +
            'else grep -Fq "$3" "$1" 2>/dev/null; fi';
        return ['/bin/sh', '-c', script, 'sh', binPath, appImageInnerBin, WAYLAND_UNSCALED_FEATURE];
    }
    return ['grep', '-Fq', WAYLAND_UNSCALED_FEATURE, binPath];
}

export function binarySupportsUnscaledSync(binPath, home, appImageInnerBin = null) {
    const sig = statSignature(binPath);
    if (!sig)
        return false;
    const cache = loadCache(home);
    const cached = cache[binPath];
    if (cached && cached.sig === sig && typeof cached.supports === 'boolean')
        return cached.supports;

    let supports;
    try {
        const proc = Gio.Subprocess.new(
            buildProbeCommand(binPath, appImageInnerBin),
            Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        proc.wait(null);
        supports = proc.get_successful();
    } catch {
        supports = false;
    }
    cache[binPath] = { sig, supports };
    saveCache(home, cache);
    return supports;
}

export function binarySupportsUnscaledAsync(binPath, home, appImageInnerBin = null, cancellable = null) {
    const sig = statSignature(binPath);
    if (!sig)
        return Promise.resolve(false);
    const cache = loadCache(home);
    const cached = cache[binPath];
    if (cached && cached.sig === sig && typeof cached.supports === 'boolean')
        return Promise.resolve(cached.supports);

    return new Promise(resolve => {
        try {
            const proc = Gio.Subprocess.new(
                buildProbeCommand(binPath, appImageInnerBin),
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
            proc.wait_async(cancellable, (source, res) => {
                let supports;
                try {
                    source.wait_finish(res);
                    supports = source.get_successful();
                } catch {
                    supports = false;
                }
                const fresh = loadCache(home);
                fresh[binPath] = { sig, supports };
                saveCache(home, fresh);
                resolve(supports);
            });
        } catch {
            resolve(false);
        }
    });
}

// Inserts `flagsStr` into an Exec command string: right after the Flatpak app
// ID for `flatpak run ... <appId> ...`, or right after the executable token.
export function insertFlagsIntoExec(cleanExec, flagsStr) {
    if (!flagsStr)
        return cleanExec;
    const flatpakMatch = cleanExec.match(/^((?:"(?:[^"\\]|\\.)*"|\S*flatpak)\s+run\b(?:\s+--[^\s]+)*\s+([A-Za-z0-9_.-]+\.[A-Za-z0-9_.-]+))(.*)$/);
    if (flatpakMatch)
        return `${flatpakMatch[1]} ${flagsStr}${flatpakMatch[3]}`;

    const program = cleanExec.startsWith('"')
        ? cleanExec.match(/^"(?:[^"\\]|\\.)*"/)?.[0]
        : cleanExec.match(/^\S+/)?.[0];
    if (!program)
        throw new Error('its Exec line names no program');
    return `${program} ${flagsStr}${cleanExec.slice(program.length)}`;
}

function stripManagedFlags(exec, stripOzone) {
    let cleaned = exec.replace(OWN_UNSCALED_RE, '');
    if (stripOzone)
        cleaned = cleaned.replace(OWN_OZONE_RE, '');
    return cleaned;
}

// Parses INI-style .desktop sections ([Desktop Entry], [Desktop Action ...]).
export function parseDesktopSections(lines) {
    const sections = [];
    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (!trimmed.startsWith('[') || !trimmed.endsWith(']'))
            continue;
        const start = i;
        let end = lines.length - 1;
        for (let j = i + 1; j < lines.length; j++) {
            if (lines[j].trim().startsWith('[') && lines[j].trim().endsWith(']')) {
                end = j - 1;
                break;
            }
        }
        let exec = -1;
        let ours = -1;
        let seeded = -1;
        for (let j = start + 1; j <= end; j++) {
            if (exec < 0 && lines[j].startsWith('Exec='))
                exec = j;
            else if (ours < 0 && lines[j].startsWith(`${SCROLL_EXEC_KEY}=`))
                ours = j;
            else if (seeded < 0 && lines[j].startsWith(`${SCROLL_SEEDED_KEY}=`))
                seeded = j;
        }
        sections.push({ header: trimmed, start, end, exec, ours, seeded });
        i = end;
    }
    return sections;
}

export function inspectDesktopScroll(text) {
    if (text === null)
        return { exists: false, managed: false, seeded: false, foreign: false, factor: null, mode: null };
    const lines = text.split('\n');
    const sections = parseDesktopSections(lines);
    const main = sections.find(s => s.header === '[Desktop Entry]');
    if (!main || main.exec < 0)
        return { exists: true, managed: false, seeded: false, foreign: true, factor: null, mode: null };

    const execLine = lines[main.exec].slice('Exec='.length);
    const seeded = main.seeded >= 0 && lines[main.seeded].slice(`${SCROLL_SEEDED_KEY}=`.length).trim() === 'true';
    if (main.ours >= 0) {
        const factorMatch = execLine.match(EXTRACT_FACTOR_RE);
        const factor = factorMatch ? Number(factorMatch[1]) : null;
        const mode = factor !== null ? 'wayland' : (/--ozone-platform=x11(?=\s|$)/.test(execLine) ? 'x11' : 'custom');
        return { exists: true, managed: true, seeded, foreign: false, factor, mode };
    }

    const stripped = execLine.replace(OWN_UNSCALED_RE, '');
    if (FOREIGN_FEATURES_RE.test(stripped))
        return { exists: true, managed: false, seeded, foreign: true, factor: null, mode: null };

    const factorMatch = execLine.match(EXTRACT_FACTOR_RE);
    if (factorMatch)
        return { exists: true, managed: true, seeded, foreign: false, factor: Number(factorMatch[1]), mode: 'wayland' };

    return { exists: true, managed: false, seeded, foreign: false, factor: null, mode: null };
}

// Rewrites all sections ([Desktop Entry] + [Desktop Action *]) in `text` to
// apply `desiredFlags` (or restore originals when `desiredFlags` is null).
// Returns { text: string|null, deleteFile: boolean, skippedForeign: boolean }.
export function rewriteDesktopScrollText(text, desiredFlags, { stripOzone = false, markSeeded = false, x11WmClass = null } = {}) {
    const lines = text.split('\n');
    const initialSections = parseDesktopSections(lines);
    const main = initialSections.find(s => s.header === '[Desktop Entry]');
    if (!main || main.exec < 0)
        throw new Error('it has no Exec line');

    // Check for foreign --enable-features in any section not already managed by Pear Up.
    for (const sec of initialSections) {
        if (sec.exec < 0 || sec.ours >= 0)
            continue;
        const rawExec = lines[sec.exec].slice('Exec='.length);
        const withoutOurs = rawExec.replace(OWN_UNSCALED_RE, '');
        if (FOREIGN_FEATURES_RE.test(withoutOurs))
            return { text, deleteFile: false, skippedForeign: true };
    }

    if (desiredFlags === null && main.seeded >= 0 &&
        lines[main.seeded].slice(`${SCROLL_SEEDED_KEY}=`.length).trim() === 'true') {
        return { text: null, deleteFile: true, skippedForeign: false };
    }

    // Process sections from bottom to top so line insertions/removals do not
    // shift earlier section indices.
    for (let idx = initialSections.length - 1; idx >= 0; idx--) {
        const sec = initialSections[idx];
        if (sec.exec < 0)
            continue;
        let original = lines[sec.exec].slice('Exec='.length);
        if (sec.ours >= 0) {
            original = lines[sec.ours].slice(SCROLL_EXEC_KEY.length + 1);
        } else if (desiredFlags === null) {
            const stripped = stripManagedFlags(original, false);
            if (stripped === original)
                continue;
            original = stripped;
        } else {
            original = stripManagedFlags(original, stripOzone);
        }

        if (desiredFlags === null) {
            lines[sec.exec] = `Exec=${original}`;
            if (sec.ours >= 0)
                lines.splice(sec.ours, 1);
        } else {
            lines[sec.exec] = `Exec=${insertFlagsIntoExec(original, desiredFlags)}`;
            if (sec.ours >= 0)
                lines[sec.ours] = `${SCROLL_EXEC_KEY}=${original}`;
            else
                lines.splice(sec.exec + 1, 0, `${SCROLL_EXEC_KEY}=${original}`);
        }
    }

    // Reconcile StartupWMClass in [Desktop Entry] when X11 mode changes an
    // Electron app's WM_CLASS (e.g. Antigravity -> antigravity, 1Password ->
    // com.onepassword.OnePassword), restoring on Wayland promotion or switch-off.
    const mainNow = parseDesktopSections(lines).find(s => s.header === '[Desktop Entry]');
    if (mainNow) {
        let wmIdx = -1;
        let savedWmIdx = -1;
        for (let j = mainNow.start + 1; j <= mainNow.end; j++) {
            if (wmIdx < 0 && lines[j].startsWith('StartupWMClass='))
                wmIdx = j;
            else if (savedWmIdx < 0 && lines[j].startsWith(`${SCROLL_WMCLASS_KEY}=`))
                savedWmIdx = j;
        }
        const wantX11Wm = desiredFlags === '--ozone-platform=x11' && x11WmClass;
        if (wantX11Wm && wmIdx >= 0) {
            const origWm = savedWmIdx >= 0
                ? lines[savedWmIdx].slice(SCROLL_WMCLASS_KEY.length + 1)
                : lines[wmIdx].slice('StartupWMClass='.length);
            if (origWm !== x11WmClass) {
                lines[wmIdx] = `StartupWMClass=${x11WmClass}`;
                if (savedWmIdx >= 0)
                    lines[savedWmIdx] = `${SCROLL_WMCLASS_KEY}=${origWm}`;
                else
                    lines.splice(wmIdx + 1, 0, `${SCROLL_WMCLASS_KEY}=${origWm}`);
            }
        } else if (savedWmIdx >= 0) {
            const origWm = lines[savedWmIdx].slice(SCROLL_WMCLASS_KEY.length + 1);
            if (wmIdx >= 0)
                lines[wmIdx] = `StartupWMClass=${origWm}`;
            lines.splice(savedWmIdx, 1);
        }
    }

    if (markSeeded && desiredFlags !== null) {
        const updatedMain = parseDesktopSections(lines).find(s => s.header === '[Desktop Entry]');
        if (updatedMain && updatedMain.seeded < 0) {
            const insertAt = updatedMain.ours >= 0 ? updatedMain.ours + 1 : updatedMain.exec + 1;
            lines.splice(insertAt, 0, `${SCROLL_SEEDED_KEY}=true`);
        }
    }

    return { text: lines.join('\n'), deleteFile: false, skippedForeign: false };
}

export function discoverElectronScrollTargets(home = GLib.get_home_dir()) {
    const isRealHome = home === GLib.get_home_dir();
    const appsDir = GLib.build_filenamev([home, '.local', 'share', 'applications']);
    const autostartDir = isRealHome
        ? GLib.build_filenamev([GLib.get_user_config_dir(), 'autostart'])
        : GLib.build_filenamev([home, '.config', 'autostart']);

    const targets = [];
    for (const app of ELECTRON_SCROLL_APPS) {
        const candidateBins = app.binaries
            .filter(b => isRealHome || !b.startsWith('/'))
            .map(b => resolveHomeRel(home, b));
        const binaryPath = candidateBins.find(p => GLib.file_test(p, GLib.FileTest.IS_REGULAR)) ?? null;
        if (!binaryPath)
            continue;

        const systemSeed = (app.systemDesktops ?? [])
            .filter(p => isRealHome || !p.startsWith('/'))
            .map(p => resolveHomeRel(home, p))
            .find(p => GLib.file_test(p, GLib.FileTest.IS_REGULAR)) ?? null;

        let matchedPrimarySeed = false;
        const seedBasename = systemSeed ? GLib.path_get_basename(systemSeed) : null;
        for (const desktopName of app.desktops) {
            const userDesktopPath = GLib.build_filenamev([appsDir, desktopName]);
            if (GLib.file_test(userDesktopPath, GLib.FileTest.IS_REGULAR)) {
                targets.push({
                    kind: 'electron',
                    id: app.id,
                    name: app.name,
                    path: userDesktopPath,
                    seedFrom: null,
                    binaryPath,
                    appImageInnerBin: app.appImageInnerBin ?? null,
                    x11WmClass: app.x11WmClass ?? null,
                });
                if (desktopName === seedBasename || !seedBasename)
                    matchedPrimarySeed = true;
            }
        }
        if (!matchedPrimarySeed && systemSeed && seedBasename) {
            const primaryDesktop = GLib.build_filenamev([appsDir, seedBasename]);
            targets.push({
                kind: 'electron',
                id: app.id,
                name: app.name,
                path: primaryDesktop,
                seedFrom: systemSeed,
                binaryPath,
                appImageInnerBin: app.appImageInnerBin ?? null,
                x11WmClass: app.x11WmClass ?? null,
            });
        }

        for (const autoName of app.autostarts ?? []) {
            const autoPath = GLib.build_filenamev([autostartDir, autoName]);
            if (GLib.file_test(autoPath, GLib.FileTest.IS_REGULAR)) {
                targets.push({
                    kind: 'electron',
                    id: app.id,
                    name: `${app.name} (autostart)`,
                    path: autoPath,
                    seedFrom: null,
                    binaryPath,
                    appImageInnerBin: app.appImageInnerBin ?? null,
                    x11WmClass: null,
                });
            }
        }
    }
    return targets;
}

export function desiredElectronFlags(supportsUnscaled, factor) {
    if (factor === null)
        return null;
    if (supportsUnscaled)
        return `--ozone-platform=wayland --enable-features=${WAYLAND_UNSCALED_FEATURE}:scroll_scaling_factor/${factor}`;
    return '--ozone-platform=x11';
}

export function applyDesktopTarget(target, desiredFlags, { stripOzone = false } = {}) {
    let text = readTextOrNull(target.path);
    let markSeeded = false;
    if (text === null) {
        if (desiredFlags === null || !target.seedFrom)
            return false;
        text = readTextOrNull(target.seedFrom);
        if (text === null)
            return false;
        markSeeded = true;
    }
    const res = rewriteDesktopScrollText(text, desiredFlags, {
        stripOzone,
        markSeeded,
        x11WmClass: target.x11WmClass ?? null,
    });
    if (res.skippedForeign)
        return false;
    if (res.deleteFile) {
        try {
            Gio.File.new_for_path(target.path).delete(null);
        } catch {
            // Already gone.
        }
        return true;
    }
    if (res.text !== null && res.text !== text) {
        writeText(target.path, res.text);
        return true;
    }
    return false;
}
