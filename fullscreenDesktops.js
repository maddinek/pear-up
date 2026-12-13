// Only Mutter's fullscreen state starts a desktop switch. The optional green
// button converts a single click to fullscreen before that same path runs.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { FullscreenExit } from './fullscreenExit.js';

export const FULLSCREEN_DESKTOPS_KEY = 'fullscreen-desktops';
const GREEN_BUTTON_KEY = 'green-button-fullscreen';
const EXIT_KEY = 'pear-up-leave-button-fullscreen';
const CLICK_TIMEOUT_US = 750 * 1000;

function maximized(window) {
    return window.is_maximized?.() ?? window.get_maximized() === Meta.MaximizeFlags.BOTH;
}

function canMove(window) {
    return Meta.prefs_get_dynamic_workspaces() && window.has_focus() &&
        window.get_workspace() === global.workspace_manager.get_active_workspace() &&
        !window.is_on_all_workspaces() && !window.get_transient_for() && !window.is_skip_taskbar();
}

export class FullscreenDesktops {
    constructor(settings) {
        this._settings = settings;
        this._windows = new Map();
        this._homes = new Map();
        this._exitBound = false;
        this._reveal = null;
    }

    sync() {
        if (!this._settings.get_boolean(FULLSCREEN_DESKTOPS_KEY)) {
            this.destroy();
            return;
        }

        // Leave windows already in full screen when the switch is flipped
        // alone. Do catch new applications that start in full screen.
        for (const actor of global.get_window_actors())
            this._watch(actor.meta_window, false);
        global.window_manager.connectObject(
            'map', (_wm, actor) => this._watch(actor.meta_window, true),
            'size-change', (_wm, actor, reason) => this._sizeChange(actor.meta_window, reason),
            this);
        this._settings.connectObject('changed::' + GREEN_BUTTON_KEY, () => this._syncButton(), this);
        global.display.connectObject('notify::focus-window', () => this._syncExit(), this);
        this._syncButton();
    }

    _watch(window, mapped) {
        if (!window || this._windows.has(window) ||
            window.get_window_type() !== Meta.WindowType.NORMAL || window.is_override_redirect())
            return;

        const state = { idle: 0, home: null, desktop: null, press: null, convert: null, fromButton: false };
        this._windows.set(window, state);
        if (this._greenButton)
            this._watchButton(window, state);
        window.connectObject(
            'notify::fullscreen', () => {
                if (!window.is_fullscreen()) {
                    state.fromButton = false;
                    state.buttonOffset = null;
                }
                this._syncExit();
                this._queue(window, state);
            },
            'workspace-changed', () => {
                // A manual move supersedes our return trip. A closing window
                // loses its workspace before the unmanaged signal arrives.
                const current = window.get_workspace();
                if (state.desktop && current && current !== state.desktop)
                    this._release(state);
            },
            'unmanaged', () => this._forget(window, state, true),
            this);
        if (mapped && window.is_fullscreen()) {
            this._syncExit();
            this._queue(window, state);
        }
    }

    _syncButton() {
        this._greenButton = this._settings.get_boolean(GREEN_BUTTON_KEY);
        for (const [window, state] of this._windows) {
            window.disconnectObject(state);
            state.press = state.convert = null;
            if (this._greenButton)
                this._watchButton(window, state);
        }
        this._syncExit();
    }

    // Reveal the button for app-initiated full screen too. Only bind F11
    // when Pear Up put the window into full screen itself.
    _syncExit() {
        const focused = global.display.get_focus_window();
        const state = this._windows.get(focused);
        const target = this._greenButton && state && focused.is_fullscreen() ? focused : null;
        if (target !== (this._reveal?.window ?? null)) {
            this._reveal?.destroy();
            this._reveal = target ? new FullscreenExit(target, state.buttonOffset) : null;
        }

        const needed = !!state?.fromButton;
        if (needed === this._exitBound)
            return;
        if (needed) {
            const action = Main.wm.addKeybinding(EXIT_KEY, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL, () => {
                    const window = global.display.get_focus_window();
                    if (this._windows.get(window)?.fromButton)
                        window.unmake_fullscreen();
                });
            this._exitBound = action !== Meta.KeyBindingAction.NONE;
        } else {
            Main.wm.removeKeybinding(EXIT_KEY);
            this._exitBound = false;
        }
    }

    // Wayland clients draw their own buttons. Mutter updates user-time on
    // the window during the press, while the originating event is available.
    // Never consume the event or infer an action from its position alone.
    _watchButton(window, state) {
        window.connectObject('notify::user-time', () => {
            const event = Clutter.get_current_event();
            const last = state.press;
            state.press = null;
            if (event?.type() !== Clutter.EventType.BUTTON_PRESS ||
                event.get_button() !== Clutter.BUTTON_PRIMARY || window.is_fullscreen())
                return;

            const [x, y] = event.get_coords();
            const rect = window.get_frame_rect();
            const edge = Math.min(x - rect.x, rect.x + rect.width - x);
            if (edge < 0 || edge > 160 || y < rect.y || y > rect.y + 64)
                return;

            const time = GLib.get_monotonic_time();
            const settings = global.stage.context?.get_settings?.() ?? Clutter.Settings.get_default?.();
            const distance = settings?.double_click_distance ?? 5;
            const double = last && time - last.time <= (settings?.double_click_time ?? 400) * 1000 &&
                Math.abs(last.x - x) <= distance && Math.abs(last.y - y) <= distance;
            const offset = x - rect.x <= rect.width / 2 ? edge : -edge;
            state.press = { time, x, y, double, offset, maximized: maximized(window) };
        }, state);
    }

    _sizeChange(window, reason) {
        const state = this._windows.get(window);
        const press = state?.press;
        if (!press)
            return;
        state.press = null;
        const action = press.maximized ? Meta.SizeChange.UNMAXIMIZE : Meta.SizeChange.MAXIMIZE;
        if (reason !== action || press.double || GLib.get_monotonic_time() - press.time > CLICK_TIMEOUT_US)
            return;
        const [x, y] = global.get_pointer();
        if (Math.abs(x - press.x) > 10 || Math.abs(y - press.y) > 10)
            return; // A drag to the screen edge.

        state.convert = press;
        this._queue(window, state);
    }

    // Mutter is still mapping or resizing the window during the notification.
    // Wait for focus to settle and collapse rapid toggles into the final state.
    _queue(window, state) {
        if (state.idle)
            return;
        state.idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            state.idle = 0;
            const press = state.convert;
            state.convert = null;
            if (press && !window.is_fullscreen() && canMove(window) && maximized(window) !== press.maximized) {
                // Undo the client's maximize/restore so leaving fullscreen
                // returns to exactly the state the button was clicked in.
                const method = press.maximized ? 'maximize' : 'unmaximize';
                if (window[method].length > 0)
                    window[method](Meta.MaximizeFlags.BOTH);
                else
                    window[method]();
                state.fromButton = true;
                state.buttonOffset = press.offset;
                window.make_fullscreen();
                state.fromButton = window.is_fullscreen();
                return GLib.SOURCE_REMOVE;
            }
            if (window.is_fullscreen()) {
                if (!state.desktop)
                    this._enter(window, state);
            } else {
                this._return(window, state);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _enter(window, state) {
        const manager = global.workspace_manager;
        const home = window.get_workspace();
        if (!canMove(window))
            return;

        // Reorder the new desktop itself. Main.wm.insertWorkspace would move
        // every window to the right, invalidating other windows' return trips.
        const time = global.get_current_time();
        const index = home.index() + 1;
        let desktop = manager.get_workspace_by_index(index);
        if (!desktop || index !== manager.n_workspaces - 1 || this._homes.has(desktop) ||
            desktop.list_windows().some(w => !w.is_on_all_workspaces())) {
            desktop = manager.append_new_workspace(false, time);
            if (desktop.index() !== index)
                manager.reorder_workspace(desktop, index);
        }

        // GNOME would delete an empty home on the very next frame. Share a
        // single Shell hold across windows from the same home, even if its
        // last ordinary window closes later. No periodic polling.
        let hold = this._homes.get(home);
        if (!hold) {
            Main.wm.keepWorkspaceAlive(home, GLib.MAXINT32);
            hold = { id: home._keepAliveId, count: 0 };
            this._homes.set(home, hold);
        }
        hold.count++;
        state.home = home;
        state.desktop = desktop;
        window.change_workspace(desktop);
        if (window.get_workspace() === desktop)
            desktop.activate_with_focus(window, time);
        else
            this._release(state);
    }

    _return(window, state) {
        if (!state.desktop)
            return;
        const { home, desktop } = state;
        this._release(state);
        if (window.get_workspace() !== desktop || window.is_on_all_workspaces() || home.index() < 0)
            return;

        // An unfocused video leaving full screen must not steal the user
        // away from another desktop.
        const follow = desktop === global.workspace_manager.get_active_workspace() && window.has_focus();
        window.change_workspace(home);
        if (follow)
            home.activate_with_focus(window, global.get_current_time());
    }

    _release(state) {
        const { home } = state;
        state.home = state.desktop = null;
        const hold = this._homes.get(home);
        if (!hold || --hold.count)
            return;
        this._homes.delete(home);
        // Let Shell recheck empty desktops. Do not shorten a newer hold
        // installed by the shell or another extension.
        if (hold.id && home._keepAliveId === hold.id)
            Main.wm.keepWorkspaceAlive(home, 1);
    }

    _forget(window, state, closed) {
        window.disconnectObject(state);
        window.disconnectObject(this);
        this._windows.delete(window);
        if (state.fromButton || this._reveal?.window === window)
            this._syncExit();
        if (state.idle)
            GLib.source_remove(state.idle);
        if (!state.desktop)
            return;
        const { home, desktop } = state;
        this._release(state);
        if (closed && desktop === global.workspace_manager.get_active_workspace() &&
            home.index() >= 0 && !desktop.list_windows().some(w => w !== window && !w.is_on_all_workspaces()))
            home.activate(global.get_current_time());
    }

    destroy(restore = true) {
        global.display.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._greenButton = false;
        this._reveal?.destroy();
        this._reveal = null;
        global.window_manager.disconnectObject(this);
        for (const [window, state] of this._windows) {
            if (restore && state.fromButton)
                window.unmake_fullscreen();
            if (restore)
                this._return(window, state);
            this._forget(window, state, false);
        }
    }
}
