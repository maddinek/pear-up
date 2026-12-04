// Pear Up carries parts of this menu engine from Global Menu for GNOME by
// ShiroOSL (https://github.com/ShiroOSL/global-menu-for-gnome),
// GPL-3.0-or-later. Heavily modified here; see the project README's Credits
// for what remains theirs and what changed.
import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as BoxPointer from "resource:///org/gnome/shell/ui/boxpointer.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { LOGO_ROLE, formatAccelerator } from './systemMenu.js';
import { pinTranslationX } from './menuPin.js';
import { quitApp } from './util.js';
import {
    isFileManager,
    fileManagerName,
    compactMenuItems,
    fileMenu,
    editMenu,
    viewMenu,
    goMenu,
    windowMenu,
    helpMenu,
} from './menuTemplates.js';

// Error logging is gated behind the "debug-logging" setting (off by
// default) so the extension doesn't spam the journal in normal use.
// MenuManager keeps this in sync with the setting; toggled live.
let debugLoggingEnabled = false;

function logError(message) {
    if (debugLoggingEnabled) console.error(message);
}

// Spawn a command safely using an argv array so no shell parsing/injection
// can occur, and so arguments with spaces or special characters are passed
// through intact.
// Menu entries that work by sending the shortcut the focused application
// already listens for. Written as accelerators rather than scan codes so they
// follow the user's keyboard layout.
const SYNTHESISED_SHORTCUTS = {
    'copy': '<Control>c',
    'paste': '<Control>v',
    'cut': '<Control>x',
    'undo': '<Control>z',
    'redo': '<Control>y',
    'select-all': '<Control>a',
    'new-tab': '<Control>t',
    'print': '<Control>p',
    'emoji-picker': '<Control>period',
    'toggle-fullscreen': 'F11',
    'go-back': '<Alt>Left',
    'go-forward': '<Alt>Right',
    'delete-item': 'Delete',
    'virtual-open': 'Return',
    'properties': '<Alt>Return',
    'native-open-with': '<Shift>F10',
};

const DISPLAY_SHORTCUTS = {
    ...SYNTHESISED_SHORTCUTS,
    'new-app-window': '<Control>n',
    'new-file-manager-win': '<Control>n',
    'new-folder': '<Control><Shift>n',
    'close': '<Super>w',
    'minimize': '<Super>m',
    'quit': '<Super>q',
};

// The windows the menu bar speaks for. A dialog is its app's window like any
// other, and the app's menus still apply to it; the preferences window of an
// extension, Pear Up's own among them, is one — GNOME's Extensions app opens it
// as a modal dialog — and the bar stood empty whenever it was in front.
const MENU_WINDOW_TYPES = new Set([
    Meta.WindowType.NORMAL,
    Meta.WindowType.DIALOG,
    Meta.WindowType.MODAL_DIALOG,
]);

// Only these change what the menu bar contains. Anything else — an icon, a
// command string, a System Menu item — is handled where it is used, so the bar
// is not torn down and rebuilt for it. The extension resyncs the bar when one
// changes; the manager counts the changes, so a bar built before one is never
// mistaken for current.
export const MENU_CONTENT_KEYS = [
    'show-indicator',
    'desktop-app-name',
    'show-desktop-menus',
    'menu-app-enabled',
    'menu-file-enabled',
    'menu-edit-enabled',
    'menu-view-enabled',
    'menu-go-enabled',
    'menu-window-enabled',
    'menu-help-enabled',
    'custom-menus',
];

// Chosen from the context menu opened by Shift+F10 above. This assumes an
// English menu, so it will miss in other languages.
const OPEN_WITH_MNEMONIC = 'h';

function spawnCommand(argv) {
    try {
        GLib.spawn_async(
            null,
            argv,
            null,
            GLib.SpawnFlags.SEARCH_PATH,
            null
        );
    } catch (e) {
        logError(`[pear-up] Failed to spawn '${argv.join(' ')}': ${e}`);
    }
}

const TopLevelMenuButton = GObject.registerClass(
  class TopLevelMenuButton extends PanelMenu.Button {
    _init(label, children, appInstance = null, isAppMenu = false, refreshChildren = null) {
      super._init(0.5, label);
      this._appInstance = appInstance;
      this._children = children;
      this._refreshChildren = refreshChildren;
      this._filled = false;
      this._destroyed = false;
      this._timeoutIds = [];
      this._pinIdle = 0;
      this._pinning = false;
      this._virtualDevice = null;

      this.add_style_class_name('pearup-menu-button');
      if (isAppMenu)
          this.add_style_class_name('pearup-app-menu');
      this.menu?.actor?.add_style_class_name?.('pearup-popup-menu');

      // GNOME 50 PanelMenu.Button has no `.label` at all. Keep a local
      // handle so we never touch `.clutter_text` on undefined.
      const titleLabel = this.label ?? new St.Label({
          text: label,
          y_align: Clutter.ActorAlign.CENTER,
          style_class: 'panel-button-label',
      });
      if (!this.label) {
          this.label = titleLabel;
          this.add_child(titleLabel);
      }
      if (titleLabel.clutter_text)
          titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
      titleLabel.add_style_class_name('panel-button-label');
      this.x_expand = false;

      // The items are not built here. The bar is built for every app that
      // comes to the front, and most of its menus are never opened; seven
      // menus of St widgets made on the way to a window's open animation is
      // the cost the bar used to pay for nothing. They are made the first time
      // their menu opens instead — see _fill().

      if (this.menu) {
          // macOS puts the dropdown's left edge under the title's left edge;
          // GNOME centres the dropdown on the button and offers no alignment
          // knob. Nudge the opened menu by the width difference instead, and
          // re-pin it whenever its allocation moves — the width is only known
          // after the box pointer has laid the menu out, and the app menu
          // refills its items as it opens, changing it again.
          //
          // BoxPointer.open() always eases translation_x to 0. FADE still
          // has duration (FULL is ~0 so the bit test passes), so that tween
          // overwrites the pin — and it shows most on short titles with
          // wide menus (Files, File). Open the pointer with NONE, pin, then
          // fade opacity ourselves. Instant opens stay instant.
          //
          // The signature changed between releases: older shells take
          // open(animate) as plain flags, newer ones open(params) — and a
          // default parameter drops out of .length, which is the tell.
          const openProto = PopupMenu.PopupMenu.prototype.open;
          const none = BoxPointer.PopupAnimation.NONE;
          const fadeMs = BoxPointer.POPUP_ANIMATION_TIME || 150;
          const isInstant = animate =>
              animate === false || animate === none;
          const openAndPin = animate => {
              // Opening an open menu is a no-op upstream; keep it one here, or
              // the app menu would rebuild under the pointer.
              if (this.menu.isOpen)
                  return;
              // Filled before the prototype runs: PopupMenu.open() returns
              // early for an empty menu, so a menu that filled itself once
              // open would never open at all.
              this._fill();
              openProto.call(this.menu, none);
              this._queuePin();
              if (isInstant(animate) || !this.menu.actor)
                  return;
              this.menu.actor.opacity = 0;
              try {
                  this.menu.actor.ease({
                      opacity: 255,
                      duration: fadeMs,
                      mode: Clutter.AnimationMode.LINEAR,
                  });
              } catch {
                  this.menu.actor.opacity = 255;
              }
          };
          this.menu.open = openProto.length === 0
              ? (params = {}) => openAndPin(
                  params.animate === undefined ? true : params.animate)
              : (animate) => openAndPin(
                  animate === undefined ? true : animate);
          // Pin after the current allocation finishes. Mutating translation-x
          // from notify::allocation is what tripped clutter_actor_iter_next
          // (the actor graph changing while Clutter was walking it) and, when
          // the stage x was still NaN, wrote translation-x: nan — the File
          // click crash.
          this.menu.actor.connectObject(
              'notify::allocation', () => this._queuePin(), this.menu);
          this.menu.connectObject('open-state-changed', (menu, isOpen) => {
              if (isOpen)
                  this._queuePin();
          }, this);
      }

      // Cleanup has to hang off the signal, not an overridden destroy():
      // actors are also destroyed from the C side, when a parent goes away or
      // the shell shuts down, and that path never calls the JS method. A timer
      // outliving the button would type into whatever has focus by then.
      this.connect('destroy', () => {
          this._destroyed = true;
          if (this._pinIdle) {
              GLib.source_remove(this._pinIdle);
              this._pinIdle = 0;
          }
          for (const id of this._timeoutIds)
              GLib.source_remove(id);
          this._timeoutIds = [];
          this._virtualDevice = null;
      });
    }

    // The menu bar is kept while the same app stays in front, so items derived
    // from window state — the list of open windows and their titles — would
    // otherwise be a snapshot from whenever the bar was built. Titles change
    // constantly, so a menu with a refresh is rebuilt on every open; the rest
    // depend only on what the bar is keyed on and are built once.
    _fill() {
        if (!this.menu)
            return;
        if (this._refreshChildren) {
            this.menu.removeAll();
            this._buildSubMenu(this._refreshChildren(), this.menu);
            return;
        }
        if (this._filled)
            return;
        this._filled = true;
        this._buildSubMenu(this._children ?? [], this.menu);
        this._children = null;
    }

    // A bar kept for the next window of the same app speaks for that window's
    // app object from now on: Quit, New Window and the window list act on it.
    setApp(appInstance, refreshChildren) {
        this._appInstance = appInstance;
        if (this._refreshChildren && refreshChildren)
            this._refreshChildren = refreshChildren;
    }

    // The app menu of a kept bar, for the next app: its title, and the name a
    // screen reader gives the button.
    setTitle(title) {
        if (this.label && this.label.text !== title)
            this.label.text = title;
        if (this.accessible_name !== title)
            this.accessible_name = title;
    }

    _queuePin() {
        if (this._pinIdle)
            return;
        this._pinIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._pinIdle = 0;
            this._pinMenuOffset();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Put the dropdown's left edge under the title's. Do not assume GNOME
    // centred it: near a monitor edge the box pointer already clamps the
    // actor to the workarea. Measure where it actually is, then translate
    // by the remaining gap. Never write a non-finite translation-x — Clutter
    // treats NaN as a programming error and the shell goes with it.
    _pinMenuOffset() {
        if (!this.menu?.actor || !this.menu.isOpen || this._pinning)
            return;
        this._pinning = true;
        try {
            const actor = this.menu._boxPointer ?? this.menu.actor;
            const menuWidth = actor.get_width() || 0;
            const [buttonX] = this.get_transformed_position();
            const [menuX] = actor.get_transformed_position();
            const currentTx = Number(actor.translation_x);
            const monitor = Main.layoutManager.findMonitorForActor(this) ||
                            Main.layoutManager.primaryMonitor;
            const offset = pinTranslationX({
                buttonX,
                menuX,
                menuWidth,
                translationX: Number.isFinite(currentTx) ? currentTx : 0,
                monitorLeft: monitor?.x,
                monitorRight: monitor ? monitor.x + monitor.width : undefined,
            });
            if (offset === null)
                return;
            if (Number.isFinite(currentTx) && Math.round(currentTx) === offset)
                return;
            actor.remove_transition('translation-x');
            actor.translation_x = offset;
        } catch (e) {
            logError(`[pear-up] Error aligning menu: ${e}`);
        } finally {
            this._pinning = false;
        }
    }

    _executeNativeAction(action) {
        let display = global.display;
        let window = display.get_focus_window();

        if (action === "close") {
            // File → Close Window and Window → Close. One window, the focused
            // one. Quit is a different action; it used to share this id, which
            // took every window of the app with it.
            if (window)
                window.delete(global.get_current_time());
            return true;
        } else if (action === "quit") {
            // The same quit as Cmd+Q, so the menu item and the shortcut
            // cannot drift apart.
            try {
                quitApp(this._appInstance, window);
            } catch (e) {
                logError(`[pear-up] Failed to quit: ${e}`);
            }
            return true;
        } else if (action === "minimize") {
            if (window) window.minimize();
            return true;
        } else if (action === "maximize") {
            if (window) this._toggleMaximized(window);
            return true;
        }

        if (action.startsWith("custom-command:")) {
            let cmd = action.slice("custom-command:".length);
            try {
                let [, argv] = GLib.shell_parse_argv(cmd);
                spawnCommand(argv);
            } catch (e) {
                logError(`[pear-up] Invalid custom command '${cmd}': ${e}`);
            }
            return true;
        }

        if (action.startsWith("custom-shortcut:")) {
            let accel = action.slice("custom-shortcut:".length);
            this._sendAccelerator(accel);
            return true;
        }

        if (action.startsWith("activate-window:")) {
            let winId = action.split(":")[1];
            if (this._appInstance) {
                let appWindows = this._appInstance.get_windows();
                let targetWin = appWindows.find(w => w.get_id().toString() === winId);
                if (targetWin) {
                    targetWin.activate(global.get_current_time());
                    return true;
                }
            }
            return false;
        }

        if (action === "new-app-window") {
            if (this._appInstance) {
                this._appInstance.open_new_window(-1);
                return true;
            }
            return false;
        }

        if (action.startsWith("app-details:")) {
            let appId = action.split(":")[1];
            // The shell's app database is the one source of "is this
            // installed" that exists on every supported release —
            // DesktopAppInfo's statics were split off to GioUnix.
            if (appId && Shell.AppSystem.get_default().lookup_app(appId)) {
                spawnCommand(['gnome-software', `--details=${appId}`]);
                return true;
            }
            if (appId) {
                // A desktop id guessed from wm_class usually resolves to
                // nothing, and gnome-software would open into a void.
                Main.notify('Pear Up', `Could not identify “${appId}” as an installed application.`);
                return true;
            }
        }

        if (action === "new-file-manager-win") {
            // Opening the home folder raises whichever window already shows it
            // rather than adding one, so ask the app for a window and only fall
            // back to the folder when there is no app to ask.
            if (this._appInstance) {
                this._appInstance.open_new_window(-1);
                return true;
            }
            spawnCommand(['xdg-open', GLib.get_home_dir()]);
            return true;
        }

        try {
            if (action === "open-file-manager" || action === "go-home") {
                spawnCommand(['xdg-open', GLib.get_home_dir()]);
                return true;
            } else if (action === "new-folder") {
                this._createNewFolder();
                return true;
            } else if (action === "open-settings") {
                spawnCommand(['gnome-control-center']);
                return true;
            } else if (action === "empty-bin") {
                spawnCommand(['gio', 'trash', '--empty']);
                return true;
            } else if (action === "open-system-help") {
                spawnCommand(['yelp']);
                return true;
            } else if (action === "go-recents") {
                spawnCommand(['xdg-open', 'recent:///']);
                return true;
            } else if (action === "go-documents") {
                let path = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS) || `${GLib.get_home_dir()}/Documents`;
                spawnCommand(['xdg-open', path]);
                return true;
            } else if (action === "go-desktop") {
                let path = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP) || `${GLib.get_home_dir()}/Desktop`;
                spawnCommand(['xdg-open', path]);
                return true;
            } else if (action === "go-downloads") {
                let path = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) || `${GLib.get_home_dir()}/Downloads`;
                spawnCommand(['xdg-open', path]);
                return true;
            }
        } catch (e) {
            logError(`[pear-up] Process execution error: ${e}`);
        }

        // Everything below is "press the shortcut the focused app already
        // has", since there is no portable way to invoke an app's menu item
        // directly. Accelerators are given as text and sent as keyvals, so
        // they land on the right key whatever the keyboard layout — sending
        // raw scan codes would trigger whatever sits in that physical position
        // on AZERTY or Dvorak.
        const accel = SYNTHESISED_SHORTCUTS[action];
        if (!accel)
            return false;

        if (action === 'native-open-with') {
            // Open the context menu, then pick its "Open With" entry once it
            // has had a moment to appear.
            this._sendAccelerator(accel);
            let timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                this._timeoutIds = this._timeoutIds.filter(id => id !== timeoutId);
                this._sendAccelerator(OPEN_WITH_MNEMONIC);
                return GLib.SOURCE_REMOVE;
            });
            this._timeoutIds.push(timeoutId);
            return true;
        }

        this._sendAccelerator(accel);
        return true;
    }

    // is_maximized() and the argument-less maximize()/unmaximize() arrived in
    // mutter 49. On older shells the state is a flags getter and the calls take
    // a direction, so pick whichever this one provides.
    _toggleMaximized(window) {
        const maximized = typeof window.is_maximized === 'function'
            ? window.is_maximized()
            : window.get_maximized() !== 0;

        if (maximized) {
            if (window.unmaximize.length > 0)
                window.unmaximize(Meta.MaximizeFlags.BOTH);
            else
                window.unmaximize();
        } else if (window.maximize.length > 0) {
            window.maximize(Meta.MaximizeFlags.BOTH);
        } else {
            window.maximize();
        }
    }

    // One device per button, created on first use and released with it.
    _virtualKeyboard() {
        if (this._virtualDevice)
            return this._virtualDevice;

        try {
            const backend = global.stage?.context?.get_backend?.() ?? Clutter.get_default_backend?.();
            const seat = backend.get_default_seat();
            this._virtualDevice = seat.create_virtual_device(
                Clutter.InputDeviceType.KEYBOARD_DEVICE);
        } catch (e) {
            logError(`[pear-up] Could not create a virtual keyboard: ${e}`);
            this._virtualDevice = null;
        }

        return this._virtualDevice;
    }

    // Turns a GTK-style accelerator ("<Control><Alt>t") into a keyval and a
    // list of modifier keyvals. Clutter has no accelerator parser — only
    // keyval_name in the opposite direction — and Gdk is not available inside
    // the shell, so do it here. Returns null when the key cannot be resolved.
    _parseAccelerator(accel) {
        const modifiers = {
            control: Clutter.KEY_Control_L,
            primary: Clutter.KEY_Control_L,
            ctrl: Clutter.KEY_Control_L,
            shift: Clutter.KEY_Shift_L,
            alt: Clutter.KEY_Alt_L,
            mod1: Clutter.KEY_Alt_L,
            super: Clutter.KEY_Super_L,
            meta: Clutter.KEY_Super_L,
        };

        let rest = accel.trim();
        let modKeyvals = [];
        let match;
        while ((match = /^<([A-Za-z0-9]+)>/.exec(rest)) !== null) {
            const keyval = modifiers[match[1].toLowerCase()];
            if (keyval === undefined) {
                logError(`[pear-up] Unknown modifier '<${match[1]}>' in '${accel}'`);
                return null;
            }
            if (!modKeyvals.includes(keyval))
                modKeyvals.push(keyval);
            rest = rest.slice(match[0].length);
        }

        if (rest.length === 0)
            return null;

        // Single printable characters are their own keyval; anything longer is
        // a key name as spelled in Clutter's KEY_ constants.
        let keyval = rest.length === 1
            ? rest.toLowerCase().charCodeAt(0)
            : Clutter[`KEY_${rest}`];

        if (typeof keyval !== 'number') {
            logError(`[pear-up] Unknown key '${rest}' in '${accel}'`);
            return null;
        }

        return { keyval, modKeyvals };
    }

    // Sends an arbitrary GTK-style accelerator as a real key event, for
    // user-defined custom shortcuts.
    _sendAccelerator(accel) {
        const parsed = this._parseAccelerator(accel);
        if (!parsed) {
            Main.notify('Pear Up', `Could not understand the shortcut “${accel}”.`);
            return;
        }

        const { keyval, modKeyvals } = parsed;
        const device = this._virtualKeyboard();
        if (!device)
            return;

        // notify_keyval wants millisecond event stamps comparable to
        // global.get_current_time(), not the microseconds get_monotonic_time().
        let time = global.get_current_time();
        const press = k => {
            device.notify_keyval(time, k, Clutter.KeyState.PRESSED);
            time += 5;
        };
        const release = k => {
            device.notify_keyval(time, k, Clutter.KeyState.RELEASED);
            time += 5;
        };

        try {
            modKeyvals.forEach(press);
            press(keyval);
            release(keyval);
        } catch (e) {
            logError(`[pear-up] Failed to send accelerator '${accel}': ${e}`);
        } finally {
            // Always let the modifiers go: leaving one pressed would wedge the
            // keyboard for the rest of the session.
            for (const k of modKeyvals.slice().reverse()) {
                try {
                    release(k);
                } catch {
                    // Nothing more can be done for this one.
                }
            }
        }
    }

    _createNewFolder() {
        try {
            let desktopPath = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP)
                || `${GLib.get_home_dir()}/Desktop`;
            let baseName = "Untitled Folder";
            let folderName = baseName;
            let counter = 2;
            let file = Gio.File.new_for_path(GLib.build_filenamev([desktopPath, folderName]));

            while (file.query_exists(null)) {
                folderName = `${baseName} ${counter}`;
                file = Gio.File.new_for_path(GLib.build_filenamev([desktopPath, folderName]));
                counter++;
            }

            file.make_directory(null);
        } catch (e) {
            logError(`[pear-up] Failed to create new folder: ${e}`);
        }
    }

    _buildSubMenu(menuItems, parentMenu) {
      for (const item of compactMenuItems(menuItems)) {
        if (item.type === "separator") {
          parentMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        } else if (item.type === "section-header") {
          let headerItem = new PopupMenu.PopupMenuItem(item.label, { activate: false });
          headerItem.setSensitive(false);
          headerItem.label.add_style_class_name('pearup-menu-heading');
          parentMenu.addMenuItem(headerItem);
        } else if (item.type === "submenu") {
          const subMenu = new PopupMenu.PopupSubMenuMenuItem(item.label);
          this._buildSubMenu(item.children, subMenu.menu);
          parentMenu.addMenuItem(subMenu);
        } else {
          const menuItem = new PopupMenu.PopupMenuItem(item.label);
          const rawAccel = item.action?.startsWith('custom-shortcut:')
            ? item.action.slice('custom-shortcut:'.length)
            : DISPLAY_SHORTCUTS[item.action] ?? null;
          const formattedAccel = formatAccelerator(rawAccel);
          if (formattedAccel) {
            menuItem.add_child(new St.Label({
              text: formattedAccel,
              style_class: 'pearup-menu-accel',
              x_expand: true,
              x_align: Clutter.ActorAlign.END,
              y_align: Clutter.ActorAlign.CENTER,
            }));
          }
          if (item.enabled === false) {
            menuItem.setSensitive(false);
          } else if (item.action) {
            menuItem.connect("activate", () => {
              this._executeNativeAction(item.action);
            });
          }
          parentMenu.addMenuItem(menuItem);
        }
      }
    }

  }
);

export class MenuManager {
    constructor(uuid, settings) {
        this.uuid = uuid;
        this._settings = settings;
        this._buttons = [];
        // What the bar on the panel was built for, and a count of the menu
        // settings changes seen; see _barKey().
        this._key = null;
        this._app = null;
        this._serial = 0;
        // Shell chrome only — not the file manager. A visible Nautilus
        // window should still get File/Edit/View like any other app.
        this._blacklist = ['gjs', 'org.gnome.gjs', 'gnome-shell', 'mutter'];

        debugLoggingEnabled = settings.get_boolean('debug-logging');
        this._debugLoggingChangedId = settings.connect('changed::debug-logging', () => {
            debugLoggingEnabled = settings.get_boolean('debug-logging');
        });
        this._barChromeIds = [
            settings.connect('changed::menu-bar-font-size', () => this._applyBarChrome()),
            settings.connect('changed::menu-bar-padding', () => this._applyBarChrome()),
            ...MENU_CONTENT_KEYS.map(key =>
                settings.connect(`changed::${key}`, () => this._serial++)),
        ];
    }

    // True when a normal window is actually in front, not minimized to
    // the dock / another workspace. GNOME often keeps the last window as
    // focus-window after minimize-all, which used to leave "Nautilus" stuck
    // on the bar.
    _isFrontmostWindow(window) {
        if (!window)
            return false;
        try {
            if (window.minimized)
                return false;
            if (typeof window.showing_on_its_workspace === 'function' &&
                !window.showing_on_its_workspace())
                return false;
            if (!MENU_WINDOW_TYPES.has(window.get_window_type()))
                return false;
        } catch {
            return false;
        }
        return true;
    }

    updateMenuForWindow(window) {
        let appName = '';
        let isAppFocused = false;
        let desktopId = "";
        let detectedApp = null;
        let wmClass = "";

        if (this._isFrontmostWindow(window)) {
            let windowType = window.get_window_type();

            if (MENU_WINDOW_TYPES.has(windowType)) {
                let tracker = Shell.WindowTracker.get_default();
                detectedApp = tracker.get_window_app(window);

                let checkId = detectedApp ? (detectedApp.get_id() || "") : "";
                let checkName = detectedApp ? (detectedApp.get_name() || "") : "";
                wmClass = window.get_wm_class() || "";
                // Blacklist entries match identity fields only — id, name,
                // wm_class. A window title like "Debugging gjs" must not trip
                // a blacklist entry of "gjs".
                let combinedIdentifiers = `${checkId} ${checkName} ${wmClass}`.toLowerCase();

                let isBlacklisted = this._blacklist.some(item =>
                    combinedIdentifiers.includes(item.toLowerCase())
                );

                if (!isBlacklisted && (detectedApp || wmClass)) {
                    if (detectedApp && detectedApp.is_window_backed?.() && wmClass) {
                        const appSys = Shell.AppSystem.get_default();
                        const lower = wmClass.toLowerCase();
                        for (const cand of [`${lower}.desktop`, `${lower}-app.desktop`]) {
                            const matched = appSys?.lookup_app?.(cand);
                            if (matched) {
                                detectedApp = matched;
                                break;
                            }
                        }
                    }
                    if (detectedApp) {
                        appName = detectedApp.get_name();
                        if (detectedApp.is_window_backed?.() && appName && appName === appName.toLowerCase()) {
                            appName = appName.split(/[-_\s]+/)
                                .map(w => w ? w.charAt(0).toUpperCase() + w.slice(1) : '')
                                .join(' ');
                        }
                        desktopId = detectedApp.get_id();
                        isAppFocused = true;
                    } else if (wmClass) {
                        appName = wmClass.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
                        desktopId = wmClass.toLowerCase() + ".desktop";
                        isAppFocused = true;
                    }
                } else {
                    detectedApp = null;
                }
            }
        }

        let isFiles = isFileManager(desktopId, wmClass);
        const showDesktop = !isAppFocused && this._settings.get_boolean('show-desktop-menus');
        if (showDesktop) {
            const appSys = Shell.AppSystem.get_default();
            for (const candidate of [
                'org.gnome.Nautilus.desktop',
                'org.gnome.Files.desktop',
                'thunar.desktop',
                'nemo.desktop',
                'org.kde.dolphin.desktop',
                'caja.desktop',
            ]) {
                const found = appSys?.lookup_app?.(candidate);
                if (found) {
                    detectedApp = found;
                    desktopId = candidate;
                    break;
                }
            }
            const defaultLabel = detectedApp?.get_name?.() || 'Files';
            appName = fileManagerName(this._settings.get_string('desktop-app-name'), defaultLabel);
            isFiles = true;
        }

        const appMenuChildren = () =>
            this._appMenuChildren(detectedApp, appName, desktopId);

        // Nothing in front: keep the System Menu (pear) and any custom
        // menus unless show-desktop-menus anchors the file manager bar.
        const hasBar = isAppFocused || showDesktop;
        const menuData = hasBar
            ? this._appMenuData(appName, isFiles)
            : this._buildCustomMenus();
        const appMenuIndex = hasBar && this._settings.get_boolean('menu-app-enabled')
            ? 0 : -1;

        // Focus moves between windows all the time — and lands on a window as
        // its open animation starts, or as a desktop switch ends. Most apps
        // share one bar: File, Edit, View, Go, Window and Help say the same for
        // all of them, and the app menu is filled as it opens. So the bar is
        // kept when another app comes to the front as well, and only the app
        // menu's title changes. It is built again when a menu would hold
        // something else, as the file manager's do.
        //
        // A menu left open as another app comes to the front would still show
        // the last app's windows and name while acting on the new one's, so it
        // closes, as it did when the bar was built again.
        const key = this._barKey(isAppFocused, menuData, appMenuIndex);
        const app = JSON.stringify([desktopId, appName]);
        if (this._canReuse(key)) {
            const otherApp = app !== this._app;
            this._buttons.forEach((btn, index) => {
                if (otherApp && btn.menu?.isOpen)
                    btn.menu.close();
                btn.setApp(detectedApp, appMenuChildren);
                if (index === appMenuIndex)
                    btn.setTitle(appName);
            });
            this._app = app;
            return false;
        }

        this.clear();

        menuData.forEach((item, index) => {
            let isAppMenu = index === appMenuIndex;
            let refresh = isAppMenu ? appMenuChildren : null;
            let btn = new TopLevelMenuButton(item.label, item.children, detectedApp, isAppMenu, refresh);
            Main.panel.addToStatusArea(`${this.uuid}-${index}`, btn, this._slotFor(index), 'left');
            this._buttons.push(btn);
        });
        this._applyBarChrome();
        // Published last: a build that threw part-way leaves no key, so the
        // next sync builds again rather than trusting half a bar.
        this._key = key;
        this._app = app;
        return true;
    }

    // The menus of the bar for the app in front, as data: cheap to make, and
    // what a kept bar is compared by.
    _appMenuData(appName, isFiles) {
        let menuData = [];

        // The app menu's items come from live window state, so they are made
        // as it opens rather than here.
        if (this._settings.get_boolean('menu-app-enabled')) {
            menuData.push({ type: "submenu", label: appName, children: null });
        }

        if (this._settings.get_boolean('menu-file-enabled'))
            menuData.push(fileMenu(isFiles,
                fileManagerName(this._settings.get_string('desktop-app-name'), appName)));
        if (this._settings.get_boolean('menu-edit-enabled'))
            menuData.push(editMenu());
        if (this._settings.get_boolean('menu-view-enabled'))
            menuData.push(viewMenu());
        if (this._settings.get_boolean('menu-go-enabled'))
            menuData.push(goMenu(isFiles));
        if (this._settings.get_boolean('menu-window-enabled'))
            menuData.push(windowMenu());
        if (this._settings.get_boolean('menu-help-enabled'))
            menuData.push(helpMenu());

        menuData.push(...this._buildCustomMenus());
        return menuData;
    }

    // Everything the bar's contents follow: whether an app is in front, every
    // menu's title and items but the app menu's title, which a kept bar takes
    // from the app in front, and the menu settings, through the count of their
    // changes.
    _barKey(isAppFocused, menuData, appMenuIndex) {
        return JSON.stringify([isAppFocused, this._serial,
            menuData.map((item, index) =>
                index === appMenuIndex ? null : [item.label, item.children])]);
    }

    // The bar on the panel can be kept only if it is still the one built for
    // this key and still where it was put. A panel rebuild, another extension
    // destroying a role or slotting an indicator in among ours, and a new
    // System Menu button all leave the key unchanged, so check the buttons as
    // well: each alive, still holding its role, and in its slot after the pear.
    _canReuse(key) {
        if (this._key === null || key !== this._key)
            return false;

        const box = Main.panel._leftBox;
        const children = box?.get_children() ?? [];
        return this._buttons.every((btn, index) =>
            !btn._destroyed &&
            Main.panel.statusArea[`${this.uuid}-${index}`] === btn &&
            btn.container?.get_parent() === box &&
            children.indexOf(btn.container) === this._slotFor(index, children));
    }

    // The next sync builds the bar afresh, whatever it finds.
    invalidate() {
        this._key = null;
    }

    // Type size and title spacing are settings. Applied as inline style
    // because they have to change with the slider, not on a stylesheet reload.
    //
    // Spacing has to go through -minimum/-natural-hpadding: PanelMenu's
    // ButtonBox measures its own width and places its child from those two
    // theme properties alone, and never consults CSS padding — setting
    // `padding` here looks right and does nothing.
    _applyBarChrome() {
        const px = this._settings.get_int('menu-bar-font-size');
        const pad = this._settings.get_int('menu-bar-padding');
        for (const btn of this._buttons) {
            btn.set_style(`-natural-hpadding: ${pad}px; -minimum-hpadding: ${pad}px;`);
            btn.label?.set_style(`font-size: ${px}px;`);
            if (btn.menu?.box)
                btn.menu.box.set_style(`font-size: ${px}px;`);
        }
    }

    // Where the nth menu goes: immediately after the System Menu button,
    // wherever the panel has actually put it.
    //
    // This used to be `index + 1`, which assumed our own button owned slot 0.
    // It does not: any extension that claims the left edge first takes that
    // slot, and then every menu inserted at a fixed index pushes our button one
    // place further right. On Bazzite, whose distro logo menu does exactly that,
    // the System Menu ended up ninth — behind the whole menu bar.
    _slotFor(index, children = null) {
        const box = Main.panel._leftBox;
        const logo = Main.panel.statusArea[LOGO_ROLE]?.container;
        if (!box || !logo)
            return index;

        const after = (children ?? box.get_children()).indexOf(logo) + 1;
        return (after > 0 ? after : 0) + index;
    }

    // The application menu, rebuilt from live window state each time it opens.
    _appMenuChildren(detectedApp, appName, desktopId) {
        const children = [];

        const openWindows = detectedApp?.get_windows() ?? [];
        if (openWindows.length > 0) {
            children.push({ type: "section-header", label: "Open Windows" });
            for (const win of openWindows) {
                children.push({
                    label: win.get_title() || appName,
                    action: `activate-window:${win.get_id()}`,
                });
            }
            children.push({ type: "separator" });
        }

        children.push(
            { label: "New Window", action: "new-app-window" },
            { type: "separator" },
            { label: "App Details", action: `app-details:${desktopId}` },
            { type: "separator" },
            { label: `Quit ${appName}`, action: "quit" }
        );

        return children;
    }

    _buildCustomMenus() {
        let raw = this._settings.get_string('custom-menus') || '[]';
        let sections;
        try {
            sections = JSON.parse(raw);
        } catch {
            // Hand-edited JSON, or a setting written by an older version.
            sections = [];
        }

        return sections
            .filter(section => section && section.enabled !== false)
            .map(section => {
                let items = Array.isArray(section.items) ? section.items : [];
                let children = items
                    .filter(entry => entry && entry.value)
                    .map(entry => ({
                        label: entry.label || '(untitled)',
                        action: entry.kind === 'shortcut'
                            ? `custom-shortcut:${entry.value}`
                            : `custom-command:${entry.value}`,
                    }));

                if (children.length === 0) {
                    children.push({
                        label: 'No items configured',
                        enabled: false,
                        placeholder: true,
                    });
                }

                return { type: "submenu", label: section.label || 'Custom', children };
            });
    }

    // Panel roles we claimed but no longer track. If an earlier manager
    // instance was dropped without clearing — a disable/enable race, or an
    // enable() that threw part-way through building the bar — its buttons stay
    // parented to the panel while our _buttons array is empty. Those actors
    // can then never be removed, and the role name stays taken so the next
    // addToStatusArea() for it throws. Sweeping by role keeps clear() the
    // single source of truth.
    _sweepOrphanedRoles() {
        let prefix = `${this.uuid}-`;
        for (let role of Object.keys(Main.panel.statusArea)) {
            if (!role.startsWith(prefix))
                continue;

            let indicator = Main.panel.statusArea[role];
            if (this._buttons.includes(indicator))
                continue;

            try {
                // The panel's own destroy handler frees the role name, so only
                // clear it by hand if the actor refused to go — otherwise an
                // undestroyed button would be left parented with nothing
                // tracking it.
                indicator.destroy();
            } catch (e) {
                logError(`Failed to destroy orphaned menu button ${role}: ${e}`);
                continue;
            }
            delete Main.panel.statusArea[role];
        }
    }

    clear() {
        this._key = null;
        // One button throwing must not strand the rest on the panel.
        this._buttons.forEach(btn => {
            try {
                btn.destroy();
            } catch (e) {
                logError(`Failed to destroy menu button: ${e}`);
            }
        });
        this._buttons = [];
        this._sweepOrphanedRoles();
    }

    destroy() {
        if (this._settings && this._debugLoggingChangedId) {
            this._settings.disconnect(this._debugLoggingChangedId);
            this._debugLoggingChangedId = null;
        }
        if (this._settings && this._barChromeIds) {
            for (const id of this._barChromeIds)
                this._settings.disconnect(id);
            this._barChromeIds = [];
        }
        this.clear();
    }
}
