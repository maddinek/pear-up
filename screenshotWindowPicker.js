import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const SCREENSHOT_WINDOW_PICKER_KEY = 'screenshot-window-picker';

export class ScreenshotWindowPicker {
    constructor(settings) {
        this._settings = settings;
        this._ui = Main.screenshotUI;
        this._pressed = null;
        this._ui?.connectObject(
            'captured-event', (_ui, event) => this._onEvent(event),
            'closed', () => {
                this._pressed = null;
                if (this._settings.get_boolean(SCREENSHOT_WINDOW_PICKER_KEY) && this._ui._windowButton?.checked)
                    this._ui._selectionButton.checked = true;
            },
            this);
    }

    destroy() {
        this._ui?.disconnectObject(this);
        this._pressed = null;
    }

    _windowAt(event) {
        const windows = this._ui._windowSelectors?.flatMap(selector => selector.windows?.() ?? []) ?? [];
        for (let actor = global.stage.get_event_actor(event); actor && actor !== this._ui; actor = actor.get_parent()) {
            if (windows.includes(actor))
                return actor;
        }
        return null;
    }

    _onEvent(event) {
        const ui = this._ui;
        if (!this._settings.get_boolean(SCREENSHOT_WINDOW_PICKER_KEY) ||
            !ui.visible || !ui._shotButton?.checked || !ui._windowButton?.reactive ||
            typeof ui._onCaptureButtonClicked !== 'function')
            return Clutter.EVENT_PROPAGATE;

        if (event.type() === Clutter.EventType.KEY_PRESS &&
            event.get_key_symbol() === Clutter.KEY_space &&
            !(event.get_state() & (Clutter.ModifierType.CONTROL_MASK |
                Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK))) {
            // Enter stays the keyboard capture key in both modes.
            if (ui._selectionButton?.checked) {
                ui._windowButton.checked = true;
                return Clutter.EVENT_STOP;
            }
            if (ui._windowButton.checked) {
                ui._selectionButton.checked = true;
                return Clutter.EVENT_STOP;
            }
        }

        if (!ui._windowButton.checked)
            return Clutter.EVENT_PROPAGATE;

        if (event.type() === Clutter.EventType.BUTTON_PRESS && event.get_button() === 1) {
            this._pressed = this._windowAt(event);
            if (this._pressed)
                return Clutter.EVENT_STOP;
        } else if (event.type() === Clutter.EventType.BUTTON_RELEASE && event.get_button() === 1) {
            const window = this._windowAt(event);
            const pressed = this._pressed;
            this._pressed = null;
            if (pressed && window === pressed) {
                window.checked = true;
                ui._onCaptureButtonClicked().catch(error => console.error(error));
            }
            if (pressed)
                return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }
}
