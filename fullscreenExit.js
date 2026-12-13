// The app's title bar is gone in full screen. Listen for movement on the
// focused window's monitor, without placing an input strip over its content.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const REVEAL_MS = 120;
const BUTTON_SIZE = 36;
const TOP_MARGIN = 6;

export class FullscreenExit {
    constructor(window, offset) {
        this.window = window;
        this._offset = offset;
        this._timer = 0;
        this._button = null;
        this._tracker = global.backend.get_cursor_tracker?.() ??
            Meta.CursorTracker.get_for_display(global.display);
        this._tracker.connectObject('position-invalidated', () => this._motion(), this);
        Main.overview.connectObject('showing', () => this._hide(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._hide(), this);
        window.connectObject('notify::main-monitor', () => this._hide(), this);
    }

    _motion() {
        const [x, y, mask] = global.get_pointer();
        const monitor = Main.layoutManager.monitors[this.window.get_monitor()];
        if (!monitor)
            return;
        const top = y - monitor.y;
        const inside = x >= monitor.x && x < monitor.x + monitor.width && top >= 0;
        if (this._button?.reactive) {
            // Leave room to travel along the edge and down onto the button.
            if (!inside || top > (TOP_MARGIN + BUTTON_SIZE + 12) * this._scale)
                this._hide(true);
            return;
        }

        if (!inside || top > 2 || (mask & Clutter.ModifierType.BUTTON1_MASK)) {
            this._cancelReveal();
            return;
        }
        if (this._timer)
            return;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REVEAL_MS, () => {
            this._timer = 0;
            if (this._canShow())
                this._show(monitor);
            return GLib.SOURCE_REMOVE;
        });
    }

    _canShow() {
        return this.window.has_focus() && this.window.is_fullscreen() &&
            Main.actionMode === Shell.ActionMode.NORMAL && !Main.overview.visible;
    }

    _show(monitor) {
        if (!this._button) {
            this._button = new St.Button({
                name: 'pearup-fullscreen-exit',
                accessible_name: 'Exit Full Screen',
                style_class: 'pearup-fullscreen-exit',
                child: new St.Icon({ icon_name: 'view-restore-symbolic', style_class: 'exit-dot' }),
            });
            this._button.connect('clicked', () => {
                if (this._canShow())
                    this.window.unmake_fullscreen();
            });
            Main.layoutManager.addChrome(this._button);
        }

        const button = this._button;
        this._scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const size = BUTTON_SIZE * this._scale;
        const margin = TOP_MARGIN * this._scale;
        // Use the entry button's distance from its nearest corner. App-initiated
        // full screen has no recorded click, so place it at the upper left.
        const offset = this._offset ?? size;
        const centre = offset < 0 ? monitor.width + offset : offset;
        const x = Math.max(margin, Math.min(Math.round(centre - size / 2), monitor.width - size - margin));
        button.set_position(monitor.x + x, monitor.y + margin);
        button.set_size(size, size);
        button.set({ reactive: true, opacity: 0, translation_y: -size });
        button.show();
        button.ease({
            opacity: 255, translation_y: 0, duration: 150,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    _cancelReveal() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    _hide(animate = false) {
        this._cancelReveal();
        const button = this._button;
        if (!button)
            return;
        button.reactive = false;
        button.ease({
            opacity: 0, translation_y: -button.height, duration: animate ? 120 : 0,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => button.hide(),
        });
    }

    destroy() {
        this._tracker.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        this.window.disconnectObject(this);
        this._cancelReveal();
        this._button?.destroy();
    }
}
