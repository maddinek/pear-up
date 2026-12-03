// Read-only power, hibernation, disk-health, and doctor helpers for Pear Up's
// Preferences window, plus async pkexec invocation of Pear Up's fixed-template
// privileged helper (scripts/pear-up-power-helper.sh).
//
// Imported ONLY by prefs.js — never by extension.js — so the GNOME Shell
// extension itself stays 100% unprivileged.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const UPOWER_DROPIN_PATH = '/etc/UPower/UPower.conf.d/50-pear-up-critical.conf';
export const SLEEP_DROPIN_PATH = '/etc/systemd/sleep.conf.d/95-pear-up-sleep.conf';
export const LOGIND_DROPIN_PATH = '/etc/systemd/logind.conf.d/95-pear-up-lid.conf';
export const HEALTH_SERVICE_NAME = 'pear-up-health.service';
export const MIN_FREE_HOME_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB

export const VALID_HELPER_ACTIONS = [
    'apply-critical',
    'remove-critical',
    'enable-lid-hibernate',
    'disable-lid-hibernate',
];

const UPOWER_DROPIN_DIR = '/etc/UPower/UPower.conf.d';
const SLEEP_DROPIN_DIR = '/etc/systemd/sleep.conf.d';
const LOGIND_DROPIN_DIR = '/etc/systemd/logind.conf.d';

// Pure parsers and evaluators, exported so unit tests can exercise every edge
// case without D-Bus or root privileges.

export function parseMemTotalKb(meminfoText) {
    if (typeof meminfoText !== 'string')
        return 0;
    const match = meminfoText.match(/^MemTotal:\s+(\d+)\s+kB/m);
    return match ? Number(match[1]) : 0;
}

export function parseDiskSwapKb(swapsText) {
    if (typeof swapsText !== 'string')
        return 0;
    let total = 0;
    const lines = swapsText.split('\n');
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

export function isSwapReadyForHibernate(memTotalKb, diskSwapKb) {
    return memTotalKb > 0 && diskSwapKb * 100 >= memTotalKb * 95;
}

export function formatGiB(kib) {
    const gib = kib / (1024 * 1024);
    return `${gib.toFixed(1)} GiB`;
}

export function evaluatePowerHealth({
    criticalAction,
    canHibernate,
    canSuspendThenHibernate,
    memTotalKb,
    diskSwapKb,
    homeFreeBytes,
}) {
    const warnings = [];
    if (criticalAction === 'Sleep' && canHibernate !== 'yes') {
        warnings.push({
            id: 'critical-sleep-no-hibernate',
            title: 'Critical Battery Action Is Sleep Without Hibernation',
            body: 'At critical battery, Sleep without hibernation can lead to a silent 0% hard power-off. ' +
                'Apply Critical Battery Protection in General → On Battery.',
        });
    }
    if (canSuspendThenHibernate === 'yes' && memTotalKb > 0 &&
        !isSwapReadyForHibernate(memTotalKb, diskSwapKb)) {
        warnings.push({
            id: 'undersized-swap',
            title: 'Disk Swap Is Smaller Than RAM',
            body: `Suspend-then-hibernate is enabled with ${formatGiB(diskSwapKb)} disk swap ` +
                `for ${formatGiB(memTotalKb)} RAM. Enlarge swap or disable Closed-Lid Hibernate.`,
        });
    }
    if (typeof homeFreeBytes === 'number' && homeFreeBytes >= 0 && homeFreeBytes < MIN_FREE_HOME_BYTES) {
        const freeGiB = (homeFreeBytes / (1024 * 1024 * 1024)).toFixed(1);
        warnings.push({
            id: 'low-disk-space',
            title: 'Low Disk Space in Home Directory',
            body: `Only ${freeGiB} GiB free in your home directory (below 10 GiB).`,
        });
    }
    return warnings;
}

function readTextSync(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(bytes) : null;
    } catch {
        return null;
    }
}

function listConfFiles(dirPath) {
    try {
        const dir = Gio.File.new_for_path(dirPath);
        if (!dir.query_exists(null))
            return [];
        const iter = dir.enumerate_children(
            'standard::name', Gio.FileQueryInfoFlags.NONE, null);
        const names = [];
        let info;
        while ((info = iter.next_file(null)) !== null) {
            const name = info.get_name();
            if (name.endsWith('.conf'))
                names.push(name);
        }
        names.sort();
        return names;
    } catch {
        return [];
    }
}

function callSystemDbusString(dest, path, iface, method, cancellable = null) {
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

function queryFreeBytes(path, cancellable = null) {
    return new Promise(resolve => {
        try {
            Gio.File.new_for_path(path).query_filesystem_info_async(
                'filesystem::free', GLib.PRIORITY_DEFAULT, cancellable,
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

// Inspects UPower, logind, RAM/swap, Pear Up's /etc drop-ins, and $HOME free
// space. Never throws if systemd/UPower/logind are absent (e.g. containers).
export async function inspectPowerState(cancellable = null) {
    const [criticalAction, canHibernate, canSuspendThenHibernate, homeFreeBytes] = await Promise.all([
        callSystemDbusString('org.freedesktop.UPower', '/org/freedesktop/UPower',
            'org.freedesktop.UPower', 'GetCriticalAction', cancellable),
        callSystemDbusString('org.freedesktop.login1', '/org/freedesktop/login1',
            'org.freedesktop.login1.Manager', 'CanHibernate', cancellable),
        callSystemDbusString('org.freedesktop.login1', '/org/freedesktop/login1',
            'org.freedesktop.login1.Manager', 'CanSuspendThenHibernate', cancellable),
        queryFreeBytes(GLib.get_home_dir(), cancellable),
    ]);

    const memTotalKb = parseMemTotalKb(readTextSync('/proc/meminfo'));
    const diskSwapKb = parseDiskSwapKb(readTextSync('/proc/swaps'));
    const swapReady = isSwapReadyForHibernate(memTotalKb, diskSwapKb);

    const pearUpCriticalInstalled = GLib.file_test(UPOWER_DROPIN_PATH, GLib.FileTest.IS_REGULAR);
    const pearUpLidHibernateInstalled =
        GLib.file_test(SLEEP_DROPIN_PATH, GLib.FileTest.IS_REGULAR) &&
        GLib.file_test(LOGIND_DROPIN_PATH, GLib.FileTest.IS_REGULAR);

    const upowerDropins = listConfFiles(UPOWER_DROPIN_DIR);
    const sleepDropins = listConfFiles(SLEEP_DROPIN_DIR);
    const logindDropins = listConfFiles(LOGIND_DROPIN_DIR);

    const externalCriticalDropins = upowerDropins.filter(name => {
        const full = GLib.build_filenamev([UPOWER_DROPIN_DIR, name]);
        if (full === UPOWER_DROPIN_PATH)
            return false;
        const text = readTextSync(full);
        return text !== null && /^\s*CriticalPowerAction\s*=/m.test(text);
    });
    const safeSleepLockDropins = sleepDropins.filter(name => {
        const full = GLib.build_filenamev([SLEEP_DROPIN_DIR, name]);
        if (full === SLEEP_DROPIN_PATH)
            return false;
        const text = readTextSync(full);
        return text !== null && /^\s*AllowHibernation\s*=\s*no\b/im.test(text);
    });

    const warnings = evaluatePowerHealth({
        criticalAction,
        canHibernate,
        canSuspendThenHibernate,
        memTotalKb,
        diskSwapKb,
        homeFreeBytes,
    });

    return {
        criticalAction,
        canHibernate,
        canSuspendThenHibernate,
        memTotalKb,
        diskSwapKb,
        swapReady,
        homeFreeBytes,
        pearUpCriticalInstalled,
        pearUpLidHibernateInstalled,
        upowerDropins,
        sleepDropins,
        logindDropins,
        externalCriticalDropins,
        safeSleepLockDropins,
        warnings,
    };
}

// Resolves a bundled helper script in either scripts/<name> (git checkout and
// install.sh) or <name> at the extension root (gnome-extensions pack zip).
export function findBundledScript(extensionPath, name) {
    if (!extensionPath)
        return null;
    for (const candidate of [
        GLib.build_filenamev([extensionPath, 'scripts', name]),
        GLib.build_filenamev([extensionPath, name]),
    ]) {
        if (GLib.file_test(candidate, GLib.FileTest.IS_REGULAR))
            return candidate;
    }
    return null;
}

function runSubprocess(argv, cancellable = null) {
    return new Promise((resolve, reject) => {
        try {
            const proc = Gio.Subprocess.new(
                argv,
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, cancellable, (source, res) => {
                try {
                    const [, stdout, stderr] = source.communicate_utf8_finish(res);
                    resolve({
                        ok: source.get_successful(),
                        status: source.get_if_exited() ? source.get_exit_status() : -1,
                        stdout: stdout ?? '',
                        stderr: stderr ?? '',
                    });
                } catch (e) {
                    reject(e);
                }
            });
        } catch (e) {
            reject(e);
        }
    });
}

// Invokes scripts/pear-up-power-helper.sh via pkexec for one of the four fixed
// subcommands. Never accepts arbitrary paths or commands.
export async function runPowerHelper(extensionPath, action, cancellable = null) {
    if (!VALID_HELPER_ACTIONS.includes(action))
        throw new Error(`Invalid power helper action: ${action}`);
    const scriptPath = findBundledScript(extensionPath, 'pear-up-power-helper.sh');
    if (!scriptPath)
        throw new Error('Power helper script (pear-up-power-helper.sh) was not found');
    const result = await runSubprocess(['pkexec', '/usr/bin/env', 'bash', scriptPath, action], cancellable);
    if (!result.ok && (result.status === 126 || result.status === 127)) {
        return {
            ...result,
            cancelled: result.status === 126,
            message: result.status === 126
                ? 'Authentication cancelled'
                : (result.stderr.trim() || 'pkexec is unavailable'),
        };
    }
    return {
        ...result,
        cancelled: false,
        message: result.ok ? null : (result.stderr.trim() || `Helper exited with status ${result.status}`),
    };
}

// User systemd service (~/.config/systemd/user/pear-up-health.service) that
// runs pear-up-doctor.sh at every graphical login — surviving GNOME upgrades
// even if GNOME Shell temporarily disables Pear Up itself.
export function healthServicePath(configDir = GLib.get_user_config_dir()) {
    return GLib.build_filenamev([configDir, 'systemd', 'user', HEALTH_SERVICE_NAME]);
}

export function healthServiceUnitContent(doctorPath) {
    return [
        '# Managed by Pear Up (General → Self-Healing & Health)',
        '[Unit]',
        'Description=Pear Up Self-Healing Health Check',
        'After=graphical-session.target',
        '',
        '[Service]',
        'Type=oneshot',
        'ExecStartPre=/usr/bin/sleep 5',
        `ExecStart=/usr/bin/env bash "${doctorPath.replace(/"/g, '\\"')}"`,
        '',
        '[Install]',
        'WantedBy=graphical-session.target',
        '',
    ].join('\n');
}

export function isHealthServiceInstalled(configDir = GLib.get_user_config_dir()) {
    const path = healthServicePath(configDir);
    const text = readTextSync(path);
    return text !== null && text.includes('Pear Up');
}

export async function setHealthServiceEnabled(extensionPath, enabled, configDir = GLib.get_user_config_dir()) {
    const unitPath = healthServicePath(configDir);
    const unitFile = Gio.File.new_for_path(unitPath);

    if (enabled) {
        const doctorPath = findBundledScript(extensionPath, 'pear-up-doctor.sh');
        if (!doctorPath)
            throw new Error('Doctor script (pear-up-doctor.sh) was not found');
        const dir = GLib.path_get_dirname(unitPath);
        if (GLib.mkdir_with_parents(dir, 0o755) !== 0)
            throw new Error(`Could not create ${dir}`);
        unitFile.replace_contents(
            new TextEncoder().encode(healthServiceUnitContent(doctorPath)),
            null, false, Gio.FileCreateFlags.NONE, null);
        // Best-effort systemctl enable: in headless test containers without a
        // user systemd instance this exits non-zero, while the unit file itself
        // is still written cleanly.
        try {
            await runSubprocess(['systemctl', '--user', 'daemon-reload']);
            await runSubprocess(['systemctl', '--user', 'enable', HEALTH_SERVICE_NAME]);
        } catch {
            // systemctl unavailable in this environment
        }
        return null;
    }

    try {
        await runSubprocess(['systemctl', '--user', 'disable', HEALTH_SERVICE_NAME]);
    } catch {
        // systemctl unavailable or unit already disabled
    }
    if (isHealthServiceInstalled(configDir)) {
        try {
            unitFile.delete(null);
        } catch {
            // Already removed
        }
    }
    try {
        await runSubprocess(['systemctl', '--user', 'daemon-reload']);
    } catch {
        // systemctl unavailable
    }
    return null;
}

export async function runDoctor(extensionPath, { checkOnly = false } = {}, cancellable = null) {
    const scriptPath = findBundledScript(extensionPath, 'pear-up-doctor.sh');
    if (!scriptPath)
        throw new Error('Doctor script (pear-up-doctor.sh) was not found');
    const argv = ['/usr/bin/env', 'bash', scriptPath];
    if (checkOnly)
        argv.push('--check');
    const result = await runSubprocess(argv, cancellable);
    const lines = result.stdout.split('\n').map(l => l.trim()).filter(Boolean);
    const issues = lines.filter(l => l.startsWith('ISSUE: ')).map(l => l.slice(7));
    const healed = lines.filter(l => l.startsWith('HEALED: ')).map(l => l.slice(8));
    const summaryLine = lines.find(l => l.startsWith('SUMMARY: '));
    const summary = summaryLine ? summaryLine.slice(9) : (result.ok ? 'Healthy' : 'Check failed');
    return { ...result, issues, healed, summary };
}
