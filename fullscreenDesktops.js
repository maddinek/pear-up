// Only Mutter's fullscreen state counts. Maximizing (including a title-bar
// double-click), tiling and resizing never start a desktop switch.
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const FULLSCREEN_DESKTOPS_KEY = 'fullscreen-desktops';

export class FullscreenDesktops {
    constructor(settings) {
        this._settings = settings;
        this._windows = new Map();
        this._homes = new Map();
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
        global.window_manager.connectObject('map', (_wm, actor) =>
            this._watch(actor.meta_window, true), this);
    }

    _watch(window, mapped) {
        if (!window || this._windows.has(window) ||
            window.get_window_type() !== Meta.WindowType.NORMAL || window.is_override_redirect())
            return;

        const state = { idle: 0, home: null, desktop: null };
        this._windows.set(window, state);
        window.connectObject(
            'notify::fullscreen', () => this._queue(window, state),
            'workspace-changed', () => {
                // A manual move supersedes our return trip. A closing window
                // loses its workspace before the unmanaged signal arrives.
                const current = window.get_workspace();
                if (state.desktop && current && current !== state.desktop)
                    this._release(state);
            },
            'unmanaged', () => this._forget(window, state, true),
            this);
        if (mapped && window.is_fullscreen())
            this._queue(window, state);
    }

    // Mutter is still mapping or resizing the window during the notification.
    // Wait for focus to settle and collapse rapid toggles into the final state.
    _queue(window, state) {
        if (state.idle)
            return;
        state.idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            state.idle = 0;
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
        if (!Meta.prefs_get_dynamic_workspaces() || !window.has_focus() ||
            !home || home !== manager.get_active_workspace() ||
            window.is_on_all_workspaces() || window.get_transient_for() || window.is_skip_taskbar())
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
        window.disconnectObject(this);
        this._windows.delete(window);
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
        global.window_manager.disconnectObject(this);
        for (const [window, state] of this._windows) {
            if (restore)
                this._return(window, state);
            this._forget(window, state, false);
        }
    }
}
