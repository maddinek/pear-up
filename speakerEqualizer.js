import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const APP = 'com.github.wwmm.easyeffects';
const PRESET = 'Framework 13 Speakers';
const UNPROCESSED = 'Unprocessed Output';
const MODEL = 'Laptop 13 (AMD Ryzen AI 300 Series)';
const AUTOSTART = 'easyeffects-speaker-eq.desktop';

function read(path) {
    const file = Gio.File.new_for_path(path);
    try {
        const [, bytes] = file.load_contents(null);
        return new TextDecoder().decode(bytes);
    } catch (error) {
        if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            return null;
        throw error;
    }
}

function write(path, contents) {
    const directory = GLib.path_get_dirname(path);
    if (GLib.mkdir_with_parents(directory, 0o755) !== 0)
        throw new Error(`Could not create ${directory}`);
    const file = Gio.File.new_for_path(path);
    file.replace_contents(new TextEncoder().encode(contents), null, false, Gio.FileCreateFlags.NONE, null);
}

function run(argv) {
    const flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
    const process = Gio.Subprocess.new(argv, flags);
    return new Promise((resolve, reject) => {
        process.communicate_utf8_async(null, null, (child, result) => {
            try {
                const [, stdout, stderr] = child.communicate_utf8_finish(result);
                if (!child.get_successful())
                    throw new Error(stderr.trim() || `${argv[0]} failed`);
                resolve(stdout.trim());
            } catch (error) {
                reject(error);
            }
        });
    });
}

export function supportsSpeakerEqualizer() {
    return read('/sys/class/dmi/id/sys_vendor')?.trim() === 'Framework' &&
        read('/sys/class/dmi/id/product_name')?.trim() === MODEL;
}

function equalizerPreset() {
    const bands = {
        band0: {type: 'Bell', frequency: 250, gain: 2.5, q: 0.9},
        band1: {type: 'Bell', frequency: 1200, gain: -1.5, q: 1},
        band2: {type: 'Bell', frequency: 3400, gain: -2, q: 1.2},
    };
    return {output: {blocklist: [], plugins_order: ['equalizer#0'], 'equalizer#0': {
        bypass: false,
        'input-gain': -3,
        'output-gain': 0,
        'num-bands': 3,
        'split-channels': false,
        left: bands,
        right: bands,
    }}};
}

function getSetting(config, name) {
    try {
        return config.get_string('Window', name);
    } catch (error) {
        if (error.matches?.(GLib.KeyFileError, GLib.KeyFileError.KEY_NOT_FOUND) ||
            error.matches?.(GLib.KeyFileError, GLib.KeyFileError.GROUP_NOT_FOUND))
            return null;
        throw error;
    }
}

export async function enableSpeakerEqualizer() {
    if (!supportsSpeakerEqualizer())
        throw new Error('This preset is tuned for the Framework Laptop 13 with Ryzen AI 300.');
    const flatpak = GLib.find_program_in_path('flatpak');
    const pactl = GLib.find_program_in_path('pactl');
    if (!flatpak || !pactl)
        throw new Error('Flatpak and pactl are needed to set up the speaker preset.');

    let major;
    try {
        const apps = await run([flatpak, 'list', '--app', '--columns=application,version']);
        const version = apps.split('\n').map(line => line.split('\t')).find(([id]) => id === APP)?.[1];
        if (!version)
            throw new Error('Easy Effects is missing.');
        major = Number(version.split('.')[0]);
    } catch {
        throw new Error('Install Easy Effects from Flathub first.');
    }
    if (major !== 8)
        throw new Error('This preset requires Easy Effects 8 from Flathub.');

    const name = await run([pactl, 'get-default-sink']);
    const sinks = JSON.parse(await run([pactl, '--format=json', 'list', 'sinks']));
    const speaker = sinks.find(sink => sink.name === name && sink.active_port === '[Out] Speaker' &&
        /^alsa_output\.pci-[\w.]+\.HiFi__Speaker__sink$/.test(name));
    if (!speaker)
        throw new Error('Select the built-in speakers as your output in Sound Settings, then try again.');

    const root = GLib.build_filenamev([GLib.get_home_dir(), '.var', 'app', APP]);
    const data = GLib.build_filenamev([root, 'data', 'easyeffects']);
    const configPath = GLib.build_filenamev([root, 'config', 'easyeffects', 'db', 'easyeffectsrc']);
    const config = new GLib.KeyFile();
    if (read(configPath) !== null)
        config.load_from_file(configPath, GLib.KeyFileFlags.KEEP_COMMENTS | GLib.KeyFileFlags.KEEP_TRANSLATIONS);
    const fallback = getSetting(config, 'outputAutoloadingFallbackPreset');
    const fallbackEnabled = getSetting(config, 'outputAutoloadingUsesFallback');
    if (fallback && fallback !== UNPROCESSED)
        throw new Error('Easy Effects already has a different output fallback preset.');
    if (fallbackEnabled === 'false')
        throw new Error('Easy Effects already has output fallback presets disabled.');
    const showTray = getSetting(config, 'showTrayIcon');
    const needsConfig = fallback !== UNPROCESSED || fallbackEnabled !== 'true' || showTray !== 'false';

    const files = [
        [`${data}/output/${PRESET}.json`, equalizerPreset()],
        [`${data}/output/${UNPROCESSED}.json`, {output: {blocklist: [], plugins_order: []}}],
        [`${data}/autoload/output/${speaker.name}:Speaker.json`, {
            device: speaker.name,
            'device-description': speaker.description,
            'device-profile': 'Speaker',
            'preset-name': PRESET,
        }],
    ];
    const missing = files.filter(([path, contents]) => {
        const existing = read(path);
        if (existing === null)
            return true;
        if (JSON.stringify(JSON.parse(existing)) !== JSON.stringify(contents))
            throw new Error(`Easy Effects already has a different ${GLib.path_get_basename(path)}.`);
        return false;
    });

    const running = (await run([flatpak, 'ps', '--columns=application'])).split('\n').includes(APP);
    if (running && (needsConfig || missing.length > 0))
        throw new Error('Quit Easy Effects completely, then try again so it can reload its settings.');

    const autostart = GLib.build_filenamev([GLib.get_user_config_dir(), 'autostart', AUTOSTART]);
    for (const [path, contents] of missing)
        write(path, `${JSON.stringify(contents, null, 2)}\n`);
    if (needsConfig) {
        config.set_boolean('Window', 'outputAutoloadingUsesFallback', true);
        config.set_string('Window', 'outputAutoloadingFallbackPreset', UNPROCESSED);
        config.set_boolean('Window', 'showTrayIcon', false);
        write(configPath, config.to_data()[0]);
    }
    if (read(autostart) === null) {
        write(autostart, '[Desktop Entry]\nType=Application\nName=Easy Effects Speaker Equalizer\n' +
            'Exec=flatpak run com.github.wwmm.easyeffects --service-mode --hide-window\nTerminal=false\n');
    }
    if (!running)
        Gio.Subprocess.new([flatpak, 'run', APP, '--service-mode', '--hide-window'], Gio.SubprocessFlags.NONE);
}
