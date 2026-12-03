#!/usr/bin/env bash
# Unit tests for scripts/pear-up-power-helper.sh and scripts/pear-up-doctor.sh
# against isolated temp fixtures and mocked binaries (no root, no network, no
# real gsettings writes).
#
#   bash tests/check-power-and-doctor.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HELPER="$REPO_ROOT/scripts/pear-up-power-helper.sh"
DOCTOR="$REPO_ROOT/scripts/pear-up-doctor.sh"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

failed=0
check() {
    local label="$1" actual="$2" expected="$3"
    if [[ "$actual" == "$expected" ]]; then
        echo "  ok   $label"
    else
        printf '  FAIL %s\n       expected: %s\n       actual:   %s\n' "$label" "$expected" "$actual" >&2
        failed=$((failed + 1))
    fi
}

check_contains() {
    local label="$1" haystack="$2" needle="$3"
    if [[ "$haystack" == *"$needle"* ]]; then
        echo "  ok   $label"
    else
        printf '  FAIL %s\n       expected to contain: %s\n       actual: %s\n' "$label" "$needle" "$haystack" >&2
        failed=$((failed + 1))
    fi
}

# --- 1. Syntax & power-helper validation ------------------------------------
bash -n "$HELPER" "$DOCTOR"
echo "  ok   bash -n syntax check passes"

rc=0
"$HELPER" >/dev/null 2>&1 || rc=$?
check "power-helper rejects missing subcommand" "$rc" "1"

rc=0
"$HELPER" bogus-command >/dev/null 2>&1 || rc=$?
check "power-helper rejects unknown subcommand" "$rc" "1"

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    err="$("$HELPER" apply-critical 2>&1 || true)"
    check_contains "power-helper refuses unprivileged execution" "$err" "must run as root"
fi

# --- 2. Doctor script against isolated fixtures -----------------------------
FAKE_BIN="$WORK/bin"
FAKE_HOME="$WORK/home"
FAKE_STATE="$WORK/state"
FAKE_LOG="$WORK/calls.log"
mkdir -p "$FAKE_BIN" "$FAKE_HOME/.config/libinput/plugins" \
    "$FAKE_HOME/.config/Cursor" \
    "$FAKE_HOME/.local/share/gnome-shell/extensions/rounded-window-corners@fxgn" \
    "$FAKE_HOME/.local/share/gnome-shell/extensions/pear-up@maddinek.github.io" \
    "$FAKE_HOME/.var/app/com.brave.Browser/config" \
    "$FAKE_HOME/.config/BraveSoftware" \
    "$FAKE_STATE"
: > "$FAKE_LOG"

# Fake gsettings recording all calls and never allowing natural-scroll access
cat > "$FAKE_BIN/gsettings" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
STATE="${FAKE_GSETTINGS_STATE:?}"
LOG="${FAKE_CALLS_LOG:?}"
echo "gsettings $*" >> "$LOG"
op="$1"; shift
case "$op" in
    list-schemas)
        printf '%s\n' org.gnome.Ptyxis.Shortcuts org.gnome.settings-daemon.plugins.media-keys org.gnome.desktop.peripherals.touchpad
        ;;
    get)
        cat "$STATE/$1|$2"
        ;;
    set)
        printf '%s\n' "$3" > "$STATE/$1|$2"
        ;;
    *)
        exit 64
        ;;
esac
FAKE
chmod +x "$FAKE_BIN/gsettings"

cat > "$FAKE_BIN/curl" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
echo "curl $*" >> "${FAKE_CALLS_LOG:?}"
out=""
url=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        -o) out="$2"; shift 2 ;;
        -*) shift ;;
        *) url="$1"; shift ;;
    esac
done
if [[ -n "$out" ]]; then
    printf 'PK-FAKE-ZIP' > "$out"
else
    printf '{"uuid":"rounded-window-corners@fxgn","download_url":"/download-extension/rounded-window-corners@fxgn.v26.shell-extension.zip"}\n'
fi
FAKE
chmod +x "$FAKE_BIN/curl"

cat > "$FAKE_BIN/gnome-extensions" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
echo "gnome-extensions $*" >> "${FAKE_CALLS_LOG:?}"
FAKE
chmod +x "$FAKE_BIN/gnome-extensions"

cat > "$FAKE_BIN/notify-send" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
echo "notify-send $*" >> "${FAKE_CALLS_LOG:?}"
FAKE
chmod +x "$FAKE_BIN/notify-send"

# Fixtures: RWC v25 (GNOME 50 only), Pear Up (50+51), Lua plugin, Brave Flatpak flags
cat > "$FAKE_HOME/.local/share/gnome-shell/extensions/rounded-window-corners@fxgn/metadata.json" <<'JSON'
{"uuid":"rounded-window-corners@fxgn","shell-version":["50"],"version":25}
JSON
cat > "$FAKE_HOME/.local/share/gnome-shell/extensions/pear-up@maddinek.github.io/metadata.json" <<'JSON'
{"uuid":"pear-up@maddinek.github.io","shell-version":["50","51"],"version":2}
JSON
cat > "$FAKE_HOME/.config/libinput/plugins/10-pear-up-macos-keys.lua" <<'LUA'
-- Pear Up
local SWAPPED = true
local WORDS = true
local DESKTOPS = true
local SHORTCUTS = true
local INSERT_COPY = true
local SHORTCUT_KEYS = "C V X L EQUAL"
LUA
cat > "$FAKE_HOME/.var/app/com.brave.Browser/config/brave-flags.conf" <<'FLAGS'
# Pear Up: touchpad scrolling at macOS’s or GNOME’s scale (Keyboard → Trackpad)
--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/1.5
FLAGS
cat > "$FAKE_HOME/.config/libinput/plugins/10-pear-up-scroll-acceleration.lua" <<'LUA'
-- Pear Up
local SPEED = 0.7
local ENGINE = true
LUA
mkdir -p "$FAKE_HOME/.var/app/org.mozilla.firefox/.mozilla/firefox/a.default" \
    "$FAKE_HOME/.local/opt/claude-desktop/current/app" \
    "$FAKE_HOME/.local/opt/antigravity-app" \
    "$FAKE_HOME/.local/share/applications"
cat > "$FAKE_HOME/.var/app/org.mozilla.firefox/.mozilla/firefox/profiles.ini" <<'INI'
[Profile0]
Name=default
IsRelative=1
Path=a.default
INI
cat > "$FAKE_HOME/.var/app/org.mozilla.firefox/.mozilla/firefox/a.default/user.js" <<'FF'
// Pear Up: macOS momentum (Keyboard → Trackpad). Switch it off there to remove these lines.
user_pref("apz.gtk.kinetic_scroll.enabled", true);
user_pref("apz.gtk.pangesture.pixel_delta_mode_multiplier", "12.0");
// Pear Up: end of macOS momentum
FF
printf 'ELF Electron/45.3.3 WaylandUnscaledTouchpadScrolling\n' > "$FAKE_HOME/.local/opt/claude-desktop/current/app/claude-desktop"
printf 'ELF Electron/44.9.1\n' > "$FAKE_HOME/.local/opt/antigravity-app/antigravity"
cat > "$FAKE_HOME/.local/share/applications/com.anthropic.Claude.desktop" <<'DESK'
[Desktop Entry]
Name=Claude
Exec=/opt/claude %U
Type=Application
DESK
cat > "$FAKE_HOME/.local/share/applications/antigravity-app.desktop" <<'DESK'
[Desktop Entry]
Name=Antigravity
Exec=/opt/antigravity %U
Type=Application
DESK

printf "'<ctrl><shift>c'\n" > "$FAKE_STATE/org.gnome.Ptyxis.Shortcuts|copy-clipboard"
printf "'<ctrl><shift>v|<shift>Insert'\n" > "$FAKE_STATE/org.gnome.Ptyxis.Shortcuts|paste-clipboard"
printf "'<ctrl>plus'\n" > "$FAKE_STATE/org.gnome.Ptyxis.Shortcuts|zoom-in"
printf "['<Super>l']\n" > "$FAKE_STATE/org.gnome.settings-daemon.plugins.media-keys|screensaver"
printf "false\n" > "$FAKE_STATE/org.gnome.desktop.peripherals.touchpad|natural-scroll"

cat > "$WORK/meminfo" <<'MEM'
MemTotal:       32000000 kB
MEM
cat > "$WORK/swaps-small" <<'SWAPS'
Filename				Type		Size		Used		Priority
/dev/zram0                              partition	16000000	0		100
/var/swap/swapfile                      file		8000000		0		0
SWAPS

# Run --check on GNOME 51.1: detects issues without modifying anything
check_out="$(
    PATH="$FAKE_BIN:$PATH" \
    FAKE_GSETTINGS_STATE="$FAKE_STATE" \
    FAKE_CALLS_LOG="$FAKE_LOG" \
    PEAR_UP_HOME="$FAKE_HOME" \
    XDG_CONFIG_HOME="$FAKE_HOME/.config" \
    PEAR_UP_EXTENSIONS_DIR="$FAKE_HOME/.local/share/gnome-shell/extensions" \
    PEAR_UP_SHELL_VERSION="GNOME Shell 51.1" \
    PEAR_UP_PROC_MEMINFO="$WORK/meminfo" \
    PEAR_UP_PROC_SWAPS="$WORK/swaps-small" \
    PEAR_UP_TEST_CRITICAL_ACTION="Sleep" \
    PEAR_UP_TEST_CAN_HIBERNATE="no" \
    PEAR_UP_TEST_CAN_STH="yes" \
    PEAR_UP_TEST_FREE_KIB="5242880" \
    "$DOCTOR" --check
)"

check_contains "--check flags RWC v25 on GNOME 51" "$check_out" "ISSUE: rounded-window-corners@fxgn needs an update for GNOME 51"
check_contains "--check flags missing Ptyxis copy-clipboard" "$check_out" "ISSUE: org.gnome.Ptyxis.Shortcuts copy-clipboard is missing <ctrl>Insert"
check_contains "--check flags missing screensaver fallback" "$check_out" "ISSUE: org.gnome.settings-daemon.plugins.media-keys screensaver is missing <Super><Control>q"
check_contains "--check flags Brave native drift" "$check_out" "ISSUE: Brave smooth-scroll flags differ"
check_contains "--check flags Firefox multiplier drift" "$check_out" "ISSUE: Firefox momentum multiplier differs from scroll plugin"
check_contains "--check flags Electron scroll drift" "$check_out" "ISSUE: Electron scroll flags out of sync"
check_contains "--check flags Sleep without hibernate" "$check_out" "ISSUE: UPower CriticalAction is Sleep"
check_contains "--check flags undersized swap" "$check_out" "ISSUE: Suspend-then-hibernate is enabled but active disk swap"
check_contains "--check flags low home free space" "$check_out" "ISSUE: Low disk space"
check "--check does not create native brave-flags.conf" "$(test -f "$FAKE_HOME/.config/brave-flags.conf" && echo yes || echo no)" "no"
check "--check sends no notifications" "$(grep -c '^notify-send' "$FAKE_LOG" || true)" "0"

# Run heal mode on GNOME 51.1: upgrades RWC, reconciles shortcuts + Brave, notifies power/disk
: > "$FAKE_LOG"
heal_out="$(
    PATH="$FAKE_BIN:$PATH" \
    FAKE_GSETTINGS_STATE="$FAKE_STATE" \
    FAKE_CALLS_LOG="$FAKE_LOG" \
    PEAR_UP_HOME="$FAKE_HOME" \
    XDG_CONFIG_HOME="$FAKE_HOME/.config" \
    PEAR_UP_EXTENSIONS_DIR="$FAKE_HOME/.local/share/gnome-shell/extensions" \
    PEAR_UP_SHELL_VERSION="GNOME Shell 51.1" \
    PEAR_UP_PROC_MEMINFO="$WORK/meminfo" \
    PEAR_UP_PROC_SWAPS="$WORK/swaps-small" \
    PEAR_UP_TEST_CRITICAL_ACTION="Sleep" \
    PEAR_UP_TEST_CAN_HIBERNATE="no" \
    PEAR_UP_TEST_CAN_STH="yes" \
    PEAR_UP_TEST_FREE_KIB="5242880" \
    "$DOCTOR"
)"

check_contains "heal downloads and enables RWC for GNOME 51" "$heal_out" "HEALED: Updated and enabled rounded-window-corners@fxgn for GNOME 51"
check_contains "heal invokes gnome-extensions install --force" "$(cat "$FAKE_LOG")" "gnome-extensions install --force"
check_contains "heal invokes gnome-extensions enable rounded-window-corners@fxgn" "$(cat "$FAKE_LOG")" "gnome-extensions enable rounded-window-corners@fxgn"
check "heal reconciles Ptyxis copy-clipboard" "$(cat "$FAKE_STATE/org.gnome.Ptyxis.Shortcuts|copy-clipboard")" "<ctrl><shift>c|<ctrl>Insert"
check "heal upgrades Ptyxis paste-clipboard from <shift>Insert to <ctrl>v" "$(cat "$FAKE_STATE/org.gnome.Ptyxis.Shortcuts|paste-clipboard")" "<ctrl><shift>v|<ctrl>v"
check "heal reconciles Cursor keybindings.json" "$(test -f "$FAKE_HOME/.config/Cursor/User/keybindings.json" && echo yes || echo no)" "yes"
check "heal reconciles Ptyxis zoom-in" "$(cat "$FAKE_STATE/org.gnome.Ptyxis.Shortcuts|zoom-in")" "<ctrl>plus|<ctrl>equal"
check "heal reconciles screensaver fallback" "$(cat "$FAKE_STATE/org.gnome.settings-daemon.plugins.media-keys|screensaver")" "['<Super>l', '<Super><Control>q']"
check_contains "heal syncs native brave-flags.conf" "$(cat "$FAKE_HOME/.config/brave-flags.conf")" "scroll_scaling_factor/1.5"
check_contains "heal updates Firefox multiplier to match ENGINE=true (24.6)" "$(cat "$FAKE_HOME/.var/app/org.mozilla.firefox/.mozilla/firefox/a.default/user.js")" '"24.6"'
check_contains "heal promotes Claude (Electron 45+) to native Wayland scaling" "$(cat "$FAKE_HOME/.local/share/applications/com.anthropic.Claude.desktop")" "--ozone-platform=wayland --enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/1.5"
check_contains "heal sets Antigravity (Electron <45) to --ozone-platform=x11" "$(cat "$FAKE_HOME/.local/share/applications/antigravity-app.desktop")" "--ozone-platform=x11"
check "guardrail: natural-scroll is NEVER touched" "$(grep -c 'natural-scroll' "$FAKE_LOG" || true)" "0"
check "guardrail: natural-scroll stays false" "$(cat "$FAKE_STATE/org.gnome.desktop.peripherals.touchpad|natural-scroll")" "false"

if [[ $failed -eq 0 ]]; then
    echo "power helper & doctor: all checks passed"
else
    echo "power helper & doctor: $failed failed" >&2
fi
exit $((failed > 0))
