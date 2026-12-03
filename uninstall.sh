#!/bin/bash
set -euo pipefail

SOURCE_DIR="$(cd "$(dirname "$0")" && pwd)"

# Without a UUID the path below would be the extensions directory itself, and
# removing it would take every installed extension with it.
EXTENSION_UUID="$(sed -n 's/.*"uuid"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$SOURCE_DIR/metadata.json")"
if [[ -z "$EXTENSION_UUID" ]]; then
    echo "Could not read \"uuid\" from $SOURCE_DIR/metadata.json" >&2
    exit 1
fi

EXTENSION_DIR="$HOME/.local/share/gnome-shell/extensions/$EXTENSION_UUID"

RESET_SETTINGS=false
if [[ "${1:-}" == "--reset-settings" ]]; then
    RESET_SETTINGS=true
elif [[ -n "${1:-}" ]]; then
    echo "Unknown option: $1" >&2
    echo "Usage: uninstall.sh [--reset-settings]" >&2
    exit 1
fi

echo "--------------------------------------------------"
echo "🧹 Removing Pear Up ($EXTENSION_UUID)"
echo "--------------------------------------------------"

# Source undo helpers BEFORE deleting $EXTENSION_DIR: when uninstall.sh is
# invoked from the installed extension directory itself, removing $EXTENSION_DIR
# first would delete scripts/lib/gsettings-undo.sh before it can be sourced.
DIR_OF_THIS_SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$DIR_OF_THIS_SCRIPT/scripts/lib/gsettings-undo.sh"

gnome-extensions disable "$EXTENSION_UUID" 2>/dev/null || true
rm -rf "$EXTENSION_DIR"

APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
rm -f "$APPS_DIR/pear-up-settings.desktop"
update-desktop-database "$APPS_DIR" 2>/dev/null || true

# The scroll acceleration plugin the preferences install, and only if it is
# Pear Up's: it has the speed line they write (or the strength line of the
# versions before) and says whose it is. The
# compositor keeps the one it loaded until the next login.
PLUGIN_PATH="${XDG_CONFIG_HOME:-$HOME/.config}/libinput/plugins/10-pear-up-scroll-acceleration.lua"
if [[ -f "$PLUGIN_PATH" ]] && grep -q -E '^local (SPEED|SLOW_GAIN) = ' "$PLUGIN_PATH" && grep -q 'Pear Up' "$PLUGIN_PATH"; then
    rm -f "$PLUGIN_PATH"
    echo "🖱️ Removed the scroll acceleration plugin; scrolling is libinput's own again after the next login."
fi

# The macOS keys plugin, by the same rule: the key list line the preferences
# write, and Pear Up's name.
KEYS_PLUGIN_PATH="${XDG_CONFIG_HOME:-$HOME/.config}/libinput/plugins/10-pear-up-macos-keys.lua"
if [[ -f "$KEYS_PLUGIN_PATH" ]] && grep -q '^local SHORTCUT_KEYS = ' "$KEYS_PLUGIN_PATH" && grep -q 'Pear Up' "$KEYS_PLUGIN_PATH"; then
    rm -f "$KEYS_PLUGIN_PATH"
    echo "⌨️ Removed the macOS keys plugin; the keys are as the keyboard sends them again after the next login."
fi

# The boot-surviving health check user service, if Pear Up installed it.
HEALTH_UNIT_PATH="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/pear-up-health.service"
if [[ -f "$HEALTH_UNIT_PATH" ]] && grep -q 'Pear Up' "$HEALTH_UNIT_PATH"; then
    systemctl --user disable --now pear-up-health.service 2>/dev/null || true
    rm -f "$HEALTH_UNIT_PATH"
    systemctl --user daemon-reload 2>/dev/null || true
    echo "🩺 Removed the Pear Up health check user service."
fi

# System-wide power drop-ins require root, so uninstall.sh only reports them.
POWER_DROPINS=()
for dropin in \
    /etc/UPower/UPower.conf.d/50-pear-up-critical.conf \
    /etc/systemd/sleep.conf.d/95-pear-up-sleep.conf \
    /etc/systemd/logind.conf.d/95-pear-up-lid.conf; do
    [[ -f "$dropin" ]] && POWER_DROPINS+=("$dropin")
done
if [[ ${#POWER_DROPINS[@]} -gt 0 ]]; then
    echo "🔋 Note: Pear Up power protection drop-ins are still present under /etc:"
    printf '     %s\n' "${POWER_DROPINS[@]}"
    echo "   Remove them with: sudo rm -f ${POWER_DROPINS[*]} && sudo systemctl restart upower && sudo systemctl reload systemd-logind"
fi

# ---------------------------------------------------------------------------
# Keyboard/system settings written by the preferences window.
#
# prefs.js appends accelerators to GNOME's own keybinding lists rather than
# replacing them, so undoing that means removing exactly those entries instead
# of resetting the whole list — resetting would throw away bindings of the
# user's own. Values it overwrites outright (Dash to Dock conflicts, button
# layout) are only reset when they still hold the exact value prefs writes;
# anything else means the user has touched them since, and we leave them alone.
#
# The helpers live in their own file so tests/check-uninstall.sh can exercise
# them against a fake gsettings without running any of this script (sourced
# above, before $EXTENSION_DIR is removed).

D2D_SCHEMA="org.gnome.shell.extensions.dash-to-dock"
D2D_UUID="dash-to-dock@micxgx.gmail.com"
D2D_SCHEMAS="$HOME/.local/share/gnome-shell/extensions/$D2D_UUID/schemas"
if [[ ! -d "$D2D_SCHEMAS" ]]; then
    for data_dir in ${XDG_DATA_DIRS:-/usr/local/share:/usr/share}; do
        if [[ -d "$data_dir/gnome-shell/extensions/$D2D_UUID/schemas" ]]; then
            D2D_SCHEMAS="$data_dir/gnome-shell/extensions/$D2D_UUID/schemas"
            break
        fi
    done
fi

RESTORED=()

if $RESET_SETTINGS; then
    # Appended accelerators: the macOS screenshot, window and dock sets.
    remove_accel org.gnome.shell.keybindings screenshot '<Super><Shift>3'
    remove_accel org.gnome.shell.keybindings show-screenshot-ui '<Super><Shift>4'
    remove_accel org.gnome.shell.keybindings show-screen-recording-ui '<Super><Shift>5'
    remove_accel org.gnome.shell.keybindings toggle-overview '<Control>Up'
    # Cmd+Q now lives in our own quit-app key; this is where older versions put it.
    remove_accel org.gnome.desktop.wm.keybindings close '<Super>q'
    remove_accel org.gnome.desktop.wm.keybindings close '<Super>w'
    remove_accel org.gnome.desktop.wm.keybindings minimize '<Super>m'
    remove_accel org.gnome.desktop.wm.keybindings toggle-fullscreen '<Super><Control>f'
    remove_accel org.gnome.settings-daemon.plugins.media-keys screensaver '<Super><Control>q'
    for i in 1 2 3 4 5 6 7 8 9; do
        remove_accel "$D2D_SCHEMA" "app-hotkey-$i" "<Super>F$i" --schemadir "$D2D_SCHEMAS"
    done

    # Ptyxis's clipboard and zoom-in shortcuts, which Inside Apps appends
    # alternatives to. Only those the preferences noted in displaced-settings
    # as theirs: alternatives the user set up are left alone. The extension's
    # schema is gone by now, but dconf still holds the note. Without Ptyxis
    # installed, the get fails and nothing is done.
    displaced_settings="$(dconf read /org/gnome/shell/extensions/pear-up/displaced-settings 2>/dev/null)" || displaced_settings=""
    if [[ "$displaced_settings" == *'org.gnome.Ptyxis.Shortcuts:copy-clipboard'* ]]; then
        remove_alternative org.gnome.Ptyxis.Shortcuts copy-clipboard '<ctrl>Insert'
    fi
    if [[ "$displaced_settings" == *'org.gnome.Ptyxis.Shortcuts:paste-clipboard'* ]]; then
        remove_alternative org.gnome.Ptyxis.Shortcuts paste-clipboard '<ctrl>v'
        remove_alternative org.gnome.Ptyxis.Shortcuts paste-clipboard '<shift>Insert'
    fi
    if [[ "$displaced_settings" == *'org.gnome.Ptyxis.Shortcuts:zoom-in'* ]]; then
        remove_alternative org.gnome.Ptyxis.Shortcuts zoom-in '<ctrl>equal'
    fi

    if command -v python3 >/dev/null 2>&1; then
        python3 - "${XDG_CONFIG_HOME:-$HOME/.config}" "$APPS_DIR" <<'PY' 2>/dev/null || true
import json, os, re, sys
config_dir, apps_dir = sys.argv[1], sys.argv[2]
MANAGED = {
    ('ctrl+insert', 'workbench.action.terminal.copySelection', 'terminalFocus && terminalTextSelected'),
    ('ctrl+insert', 'filesExplorer.copy', 'filesExplorerFocus && !inputFocus'),
    ('ctrl+v', 'workbench.action.terminal.paste', 'terminalFocus'),
}
for ide in ('Cursor', 'Antigravity IDE', 'Code'):
    kb_path = os.path.join(config_dir, ide, 'User', 'keybindings.json')
    if not os.path.isfile(kb_path):
        continue
    try:
        raw = open(kb_path, 'r', encoding='utf-8').read()
        stripped = re.sub(r'^\s*//.*$', '', raw, flags=re.M).strip()
        parsed = [] if stripped == '' else json.loads(stripped)
    except Exception:
        continue
    if not isinstance(parsed, list):
        continue
    kept = [x for x in parsed if not (isinstance(x, dict) and (x.get('key'), x.get('command'), x.get('when')) in MANAGED)]
    if kept == parsed:
        continue
    if not kept and not re.search(r'^\s*//', raw, flags=re.M):
        os.remove(kb_path)
    else:
        with open(kb_path, 'w', encoding='utf-8') as f:
            f.write(json.dumps(kept, indent=4) + '\n')

# Restore any .desktop / autostart files managed via X-Pear-Up-Scroll-Exec
SCROLL_KEY = 'X-Pear-Up-Scroll-Exec='
SEEDED_LINE = 'X-Pear-Up-Seeded=true'
for ddir in (apps_dir, os.path.join(config_dir, 'autostart')):
    if not os.path.isdir(ddir):
        continue
    for fname in os.listdir(ddir):
        if not fname.endswith('.desktop'):
            continue
        fpath = os.path.join(ddir, fname)
        if not os.path.isfile(fpath):
            continue
        try:
            text = open(fpath, 'r', encoding='utf-8').read()
        except Exception:
            continue
        if SCROLL_KEY not in text and SEEDED_LINE not in text:
            continue
        lines = text.split('\n')
        if any(l.strip() == SEEDED_LINE for l in lines):
            try:
                os.remove(fpath)
            except OSError:
                pass
            continue
        out = []
        i = 0
        changed = False
        while i < len(lines):
            if lines[i].startswith('Exec='):
                # Look ahead inside current section for X-Pear-Up-Scroll-Exec=
                j = i + 1
                ours_idx = -1
                while j < len(lines) and not (lines[j].strip().startswith('[') and lines[j].strip().endswith(']')):
                    if lines[j].startswith(SCROLL_KEY):
                        ours_idx = j
                        break
                    j += 1
                if ours_idx >= 0:
                    orig = lines[ours_idx][len(SCROLL_KEY):]
                    out.append(f'Exec={orig}')
                    for k in range(i + 1, j + 1):
                        if k != ours_idx:
                            out.append(lines[k])
                    i = j + 1
                    changed = True
                    continue
            out.append(lines[i])
            i += 1
        if changed:
            with open(fpath, 'w', encoding='utf-8') as f:
                f.write('\n'.join(out))
PY
    fi
    rm -f "${XDG_CACHE_HOME:-$HOME/.cache}/pear-up/electron-scroll-cache.json" 2>/dev/null || true

    # Outright overwrites: reset only if untouched since prefs wrote them.
    reset_if_matches "$D2D_SCHEMA" hot-keys 'false' --schemadir "$D2D_SCHEMAS"
    reset_if_matches "$D2D_SCHEMA" shortcut '[]' --schemadir "$D2D_SCHEMAS"

    # Alt/Cmd swap is an appended xkb option like any other.
    current_options="$(gsettings get org.gnome.desktop.input-sources xkb-options)" || current_options=""
    if [[ "$current_options" == *"'altwin:swap_alt_win'"* ]]; then
        updated_options="${current_options//'altwin:swap_alt_win', /}"
        updated_options="${updated_options//, 'altwin:swap_alt_win'/}"
        updated_options="${updated_options//'altwin:swap_alt_win'/}"
        [[ "$updated_options" == "['']" ]] && updated_options="[]"
        gsettings set org.gnome.desktop.input-sources xkb-options "$updated_options"
        RESTORED+=("org.gnome.desktop.input-sources xkb-options: removed 'altwin:swap_alt_win'")
    fi

    # Button layout: reset only when it equals one of the two strings prefs sets.
    current_layout="$(gsettings get org.gnome.desktop.wm.preferences button-layout)" || current_layout=""
    case "$current_layout" in
        "'close,minimize,maximize:appmenu'"|"'appmenu:minimize,maximize,close'")
            gsettings reset org.gnome.desktop.wm.preferences button-layout
            RESTORED+=("org.gnome.desktop.wm.preferences button-layout: reset to default")
            ;;
        *)
            RESTORED+=("org.gnome.desktop.wm.preferences button-layout: left alone (not the value this extension wrote)")
            ;;
    esac

    # Dash to Dock's schema lives inside its extension directory, where plain
    # gsettings cannot see it without pointing --schemadir at it. If neither
    # copy exists there is nothing to restore for it anyway.
    if [[ ! -d "$D2D_SCHEMAS" ]]; then
        echo "⚠️  Dash to Dock schemas not found; its keys were not checked." >&2
    fi

    echo ""
    echo "Keyboard and system settings:"
    if [[ ${#RESTORED[@]} -eq 0 ]]; then
        echo "  Nothing to restore."
    else
        for line in "${RESTORED[@]}"; do
            echo "  • $line"
        done
    fi
else
    echo ""
    echo "⚠️  Note: keyboard and desktop changes made from Preferences (macOS shortcut"
    echo "   sets, Alt/Cmd swap, Dash to Dock hot keys, button layout) are NOT reverted"
    echo "   by a plain uninstall. Run 'bash $0 --reset-settings' to restore them too —"
    echo "   ideally before the extension files are gone, while its schemas still exist."
fi

echo "✅ Removed. Log out and back in to unload it from the running session."
