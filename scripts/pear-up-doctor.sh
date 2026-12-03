#!/usr/bin/env bash
# Boot-surviving health check and self-healer for Pear Up.
#
# Runs automatically at login via ~/.config/systemd/user/pear-up-health.service
# (even if GNOME Shell temporarily disabled Pear Up after a major GNOME upgrade)
# or on demand from Preferences (General → Self-Healing & Health) or a terminal.
#
#   pear-up-doctor.sh          # check and auto-heal safe user-space items
#   pear-up-doctor.sh --check  # read-only check; prints status, changes nothing
#
# Guardrail: this script NEVER reads or modifies
# org.gnome.desktop.peripherals.touchpad natural-scroll.
set -euo pipefail

CHECK_ONLY=false
while [[ $# -gt 0 ]]; do
    case "$1" in
        --check)
            CHECK_ONLY=true
            shift
            ;;
        -h|--help)
            echo "Usage: $0 [--check]"
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            echo "Usage: $0 [--check]" >&2
            exit 2
            ;;
    esac
done

PEAR_UP_UUID="pear-up@maddinek.github.io"
HELPER_UUIDS=(
    "rounded-window-corners@fxgn"
    "Vitals@CoreCoding.com"
    "dash-to-dock@micxgx.gmail.com"
    "blur-my-shell@aunetx"
    "compiz-alike-magic-lamp-effect@hermes83.github.com"
)

HOME_DIR="${PEAR_UP_HOME:-$HOME}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME_DIR/.config}"
USER_EXT_DIR="${PEAR_UP_EXTENSIONS_DIR:-${XDG_DATA_HOME:-$HOME_DIR/.local/share}/gnome-shell/extensions}"
if [[ -n "${PEAR_UP_SYSTEM_EXTENSIONS_DIR+x}" ]]; then
    SYSTEM_EXT_DIR="$PEAR_UP_SYSTEM_EXTENSIONS_DIR"
elif [[ -z "${PEAR_UP_EXTENSIONS_DIR:-}" ]]; then
    SYSTEM_EXT_DIR="/usr/share/gnome-shell/extensions"
else
    SYSTEM_EXT_DIR=""
fi
EGO_BASE_URL="${PEAR_UP_EGO_BASE_URL:-https://extensions.gnome.org}"
PROC_MEMINFO="${PEAR_UP_PROC_MEMINFO:-/proc/meminfo}"
PROC_SWAPS="${PEAR_UP_PROC_SWAPS:-/proc/swaps}"

MIN_FREE_HOME_KIB=$((10 * 1024 * 1024)) # 10 GiB

ISSUES=()
HEALED=()

record_issue() {
    ISSUES+=("$1")
    echo "ISSUE: $1"
}

record_healed() {
    HEALED+=("$1")
    echo "HEALED: $1"
}

notify_user() {
    local title="$1"
    local body="$2"
    if $CHECK_ONLY; then
        return 0
    fi
    if command -v notify-send >/dev/null 2>&1; then
        notify-send --app-name="Pear Up" --icon="dialog-warning-symbolic" "$title" "$body" 2>/dev/null || true
    fi
}

detect_shell_major() {
    local raw="${PEAR_UP_SHELL_VERSION:-}"
    if [[ -z "$raw" ]] && command -v gnome-shell >/dev/null 2>&1; then
        raw="$(gnome-shell --version 2>/dev/null || true)"
    fi
    if [[ "$raw" =~ ([0-9]+)(\.[0-9]+)* ]]; then
        echo "${BASH_REMATCH[1]}"
    else
        echo ""
    fi
}

metadata_supports_major() {
    local meta_file="$1"
    local major="$2"
    python3 - "$meta_file" "$major" <<'PY'
import json, sys
meta_path, major = sys.argv[1], sys.argv[2]
try:
    with open(meta_path, 'r', encoding='utf-8') as f:
        data = json.load(f)
except Exception:
    sys.exit(2)
versions = data.get('shell-version')
if not isinstance(versions, list):
    sys.exit(2)
prefix = major + '.'
for v in versions:
    s = str(v)
    if s == major or s.startswith(prefix):
        sys.exit(0)
sys.exit(1)
PY
}

# 1. Check installed user helper extensions and auto-upgrade incompatible ones
check_extensions() {
    local major="$1"
    if [[ -z "$major" ]]; then
        echo "OK: gnome-shell version unavailable; skipped extension compatibility check"
        return 0
    fi
    echo "INFO: running GNOME Shell major version $major"

    local uuid meta
    for uuid in "${HELPER_UUIDS[@]}"; do
        meta="$USER_EXT_DIR/$uuid/metadata.json"
        if [[ ! -f "$meta" && -n "$SYSTEM_EXT_DIR" && -f "$SYSTEM_EXT_DIR/$uuid/metadata.json" ]]; then
            meta="$SYSTEM_EXT_DIR/$uuid/metadata.json"
        fi
        [[ -f "$meta" ]] || continue
        if metadata_supports_major "$meta" "$major"; then
            echo "OK: $uuid supports GNOME $major"
            continue
        fi

        if $CHECK_ONLY; then
            record_issue "$uuid needs an update for GNOME $major"
            continue
        fi

        echo "INFO: $uuid does not list GNOME $major; checking extensions.gnome.org..."
        local info_url="${EGO_BASE_URL}/extension-info/?uuid=${uuid}&shell_version=${major}"
        local download_path=""
        if command -v curl >/dev/null 2>&1; then
            local info_json
            if info_json="$(curl -fsSL --max-time 15 "$info_url" 2>/dev/null)"; then
                download_path="$(python3 -c 'import json,sys; d=json.loads(sys.stdin.read()); print(d.get("download_url") or "")' <<< "$info_json" 2>/dev/null || true)"
            fi
        fi

        if [[ -n "$download_path" ]] && command -v gnome-extensions >/dev/null 2>&1; then
            local tmpzip
            tmpzip="$(mktemp --suffix=.zip)"
            if curl -fsSL --max-time 30 "${EGO_BASE_URL}${download_path}" -o "$tmpzip" 2>/dev/null \
                && gnome-extensions install --force "$tmpzip" >/dev/null 2>&1; then
                gnome-extensions enable "$uuid" >/dev/null 2>&1 || true
                rm -f "$tmpzip"
                record_healed "Updated and enabled $uuid for GNOME $major"
                continue
            fi
            rm -f "$tmpzip"
        fi

        record_issue "$uuid is out of date for GNOME $major and could not be updated automatically"
        notify_user "Pear Up: Extension Update Needed" \
            "$uuid does not yet list GNOME $major. Open Pear Up Preferences or Extension Manager to update it."
    done

    # Check Pear Up itself
    local pear_meta=""
    if [[ -f "$USER_EXT_DIR/$PEAR_UP_UUID/metadata.json" ]]; then
        pear_meta="$USER_EXT_DIR/$PEAR_UP_UUID/metadata.json"
    elif [[ -f "/usr/share/gnome-shell/extensions/$PEAR_UP_UUID/metadata.json" ]]; then
        pear_meta="/usr/share/gnome-shell/extensions/$PEAR_UP_UUID/metadata.json"
    fi

    if [[ -n "$pear_meta" ]]; then
        if metadata_supports_major "$pear_meta" "$major"; then
            echo "OK: $PEAR_UP_UUID supports GNOME $major"
        else
            record_issue "$PEAR_UP_UUID does not list GNOME $major"
            notify_user "Pear Up Needs an Update" \
                "Installed Pear Up does not list GNOME $major yet. Update Pear Up for this GNOME release."
        fi
    fi
}

schema_exists() {
    local schema="$1"
    command -v gsettings >/dev/null 2>&1 || return 1
    gsettings list-schemas 2>/dev/null | grep -qx "$schema"
}

ensure_ptyxis_accel() {
    local key="$1"
    local token="$2"
    local default_pair="$3"
    local legacy_token="${4:-}"

    local raw current
    raw="$(gsettings get org.gnome.Ptyxis.Shortcuts "$key" 2>/dev/null || true)"
    [[ -n "$raw" ]] || return 0
    # Strip surrounding single quotes from gsettings string output
    current="${raw#\'}"
    current="${current%\'}"

    local IFS='|'
    local raw_parts=() parts=()
    read -r -a raw_parts <<< "$current"
    local p has_token=false had_legacy=false
    for p in "${raw_parts[@]}"; do
        if [[ -n "$legacy_token" && "$p" == "$legacy_token" ]]; then
            had_legacy=true
            continue
        fi
        [[ "$p" == "$token" ]] && has_token=true
        parts+=("$p")
    done
    if $has_token && ! $had_legacy; then
        echo "OK: org.gnome.Ptyxis.Shortcuts $key includes $token"
        return 0
    fi

    local joined=""
    if [[ ${#parts[@]} -gt 0 ]]; then
        joined="$(IFS='|'; echo "${parts[*]}")"
    fi
    local next
    if $has_token; then
        next="$joined"
    elif [[ -z "$joined" ]]; then
        next="$default_pair"
    else
        next="${joined}|${token}"
    fi

    if $CHECK_ONLY; then
        record_issue "org.gnome.Ptyxis.Shortcuts $key is missing $token"
    else
        if gsettings set org.gnome.Ptyxis.Shortcuts "$key" "$next" 2>/dev/null; then
            record_healed "Restored $token in org.gnome.Ptyxis.Shortcuts $key"
        else
            record_issue "Failed to update org.gnome.Ptyxis.Shortcuts $key"
        fi
    fi
}

ensure_strv_accel() {
    local schema="$1"
    local key="$2"
    local token="$3"

    local raw
    raw="$(gsettings get "$schema" "$key" 2>/dev/null || true)"
    [[ -n "$raw" ]] || return 0

    local next
    next="$(python3 - "$raw" "$token" <<'PY'
import ast, sys
raw, token = sys.argv[1].strip(), sys.argv[2]
if raw.startswith('@as '):
    raw = raw[4:].strip()
try:
    vals = ast.literal_eval(raw)
except Exception:
    sys.exit(2)
if not isinstance(vals, list):
    sys.exit(2)
if token in vals:
    sys.exit(0)
vals.append(token)
print('[' + ', '.join("'" + v.replace("'", "\\'") + "'" for v in vals) + ']')
sys.exit(1)
PY
    )" && {
        echo "OK: $schema $key includes $token"
        return 0
    }
    local rc=$?
    [[ "$rc" -eq 1 && -n "$next" ]] || return 0

    if $CHECK_ONLY; then
        record_issue "$schema $key is missing $token"
    else
        if gsettings set "$schema" "$key" "$next" 2>/dev/null; then
            record_healed "Restored $token in $schema $key"
        else
            record_issue "Failed to update $schema $key"
        fi
    fi
}

# 2. Reconcile user-space configs (Ptyxis shortcuts, screensaver fallback, Brave flags)
reconcile_user_configs() {
    local lua_file="$CONFIG_DIR/libinput/plugins/10-pear-up-macos-keys.lua"
    if [[ -f "$lua_file" ]] && grep -q 'Pear Up' "$lua_file"; then
        local insert_copy shortcuts shortcut_keys
        insert_copy="$(sed -n 's/^local INSERT_COPY = \(true\|false\)$/\1/p' "$lua_file" | head -n 1)"
        shortcuts="$(sed -n 's/^local SHORTCUTS = \(true\|false\)$/\1/p' "$lua_file" | head -n 1)"
        shortcut_keys="$(sed -n 's/^local SHORTCUT_KEYS = "\([A-Za-z0-9_ ]*\)"$/\1/p' "$lua_file" | head -n 1)"

        if [[ "$shortcuts" == "true" ]] && schema_exists "org.gnome.Ptyxis.Shortcuts"; then
            if [[ "$insert_copy" == "true" && " $shortcut_keys " == *" C "* ]]; then
                ensure_ptyxis_accel "copy-clipboard" "<ctrl>Insert" "<ctrl><shift>c|<ctrl>Insert"
            fi
            if [[ "$insert_copy" == "true" && " $shortcut_keys " == *" V "* ]]; then
                ensure_ptyxis_accel "paste-clipboard" "<ctrl>v" "<ctrl><shift>v|<ctrl>v" "<shift>Insert"
            fi
            if [[ " $shortcut_keys " == *" EQUAL "* ]]; then
                ensure_ptyxis_accel "zoom-in" "<ctrl>equal" "<ctrl>plus|<ctrl>equal"
            fi
        fi

        if [[ "$shortcuts" == "true" && "$insert_copy" == "true" ]]; then
            local ide_out
            ide_out="$(python3 - "$CONFIG_DIR" "$shortcut_keys" "$CHECK_ONLY" <<'PY'
import json, os, re, sys
config_dir, shortcut_keys, check_only = sys.argv[1], sys.argv[2], sys.argv[3] == 'true'
tokens = set(shortcut_keys.upper().split())
rules = [
    ('C', {'key': 'ctrl+insert', 'command': 'workbench.action.terminal.copySelection', 'when': 'terminalFocus && terminalTextSelected'}),
    ('C', {'key': 'ctrl+insert', 'command': 'filesExplorer.copy', 'when': 'filesExplorerFocus && !inputFocus'}),
    ('V', {'key': 'ctrl+v', 'command': 'workbench.action.terminal.paste', 'when': 'terminalFocus'}),
]
wanted = [r for letter, r in rules if letter in tokens]
for ide in ('Cursor', 'Antigravity IDE', 'Code'):
    root = os.path.join(config_dir, ide)
    if not os.path.isdir(root) or not wanted:
        continue
    kb_path = os.path.join(root, 'User', 'keybindings.json')
    parsed = []
    if os.path.isfile(kb_path):
        try:
            raw = open(kb_path, 'r', encoding='utf-8').read()
            stripped = re.sub(r'^\s*//.*$', '', raw, flags=re.M).strip()
            parsed = [] if stripped == '' else json.loads(stripped)
        except Exception:
            continue
        if not isinstance(parsed, list):
            continue
    nxt = list(parsed)
    for r in wanted:
        if not any(isinstance(x, dict) and x.get('key') == r['key'] and x.get('command') == r['command'] and x.get('when') == r['when'] for x in nxt):
            nxt.append(dict(r))
    if nxt == parsed:
        print(f'OK:{ide}')
    elif check_only:
        print(f'MISSING:{ide}')
    else:
        os.makedirs(os.path.dirname(kb_path), exist_ok=True)
        with open(kb_path, 'w', encoding='utf-8') as f:
            f.write(json.dumps(nxt, indent=4) + '\n')
        print(f'HEALED:{ide}')
PY
            )"
            while IFS= read -r line; do
                case "$line" in
                    OK:*) echo "OK: ${line#OK:} keybindings include Pear Up clipboard rules" ;;
                    MISSING:*) record_issue "${line#MISSING:} keybindings.json is missing Pear Up clipboard rules" ;;
                    HEALED:*) record_healed "Updated ${line#HEALED:} keybindings.json with Pear Up clipboard rules" ;;
                esac
            done <<< "$ide_out"
        fi

        if [[ "$shortcuts" == "true" && " $shortcut_keys " == *" L "* ]] \
            && schema_exists "org.gnome.settings-daemon.plugins.media-keys"; then
            ensure_strv_accel "org.gnome.settings-daemon.plugins.media-keys" "screensaver" "<Super><Control>q"
        fi
    fi

    # Sync Pear Up's managed smooth-scroll line between Flatpak and native brave-flags.conf
    local flatpak_flags="$HOME_DIR/.var/app/com.brave.Browser/config/brave-flags.conf"
    local native_flags="$CONFIG_DIR/brave-flags.conf"
    local has_flatpak=false has_native=false
    [[ -f "$flatpak_flags" || -d "$HOME_DIR/.var/app/com.brave.Browser" ]] && has_flatpak=true
    [[ -f "$native_flags" || -d "$CONFIG_DIR/BraveSoftware" || -x "/usr/bin/brave-browser" ]] && has_native=true

    if $has_flatpak && $has_native; then
        local sync_status
        sync_status="$(python3 - "$flatpak_flags" "$native_flags" "$CHECK_ONLY" <<'PY'
import os, re, sys

flatpak_path, native_path, check_only = sys.argv[1], sys.argv[2], sys.argv[3] == 'true'
COMMENT = '# Pear Up: touchpad scrolling at macOS’s or GNOME’s scale (Keyboard → Trackpad)'
OLD_COMMENT = '# Pear Up: touchpad scrolling as far as in GNOME’s apps (Keyboard → Trackpad)'
FLAG_RE = re.compile(r'^--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/([0-9.]+)$', re.M)
FOREIGN_RE = re.compile(r'^\s*--enable-features[=\s]', re.M)

def inspect(path):
    if not os.path.isfile(path):
        return {'exists': False, 'text': None, 'factor': None, 'foreign': False, 'mtime': 0}
    with open(path, 'r', encoding='utf-8') as f:
        text = f.read()
    m = FLAG_RE.search(text)
    if m:
        return {'exists': True, 'text': text, 'factor': m.group(1), 'foreign': False, 'mtime': os.path.getmtime(path)}
    foreign = bool(FOREIGN_RE.search(text))
    return {'exists': True, 'text': text, 'factor': None, 'foreign': foreign, 'mtime': os.path.getmtime(path)}

def apply_factor(path, factor):
    lines = []
    if os.path.isfile(path):
        with open(path, 'r', encoding='utf-8') as f:
            lines = f.read().splitlines()
    kept = [l for l in lines if l not in (COMMENT, OLD_COMMENT) and not FLAG_RE.match(l)]
    while kept and kept[-1] == '':
        kept.pop()
    kept.append(COMMENT)
    kept.append(f'--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/{factor}')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(kept) + '\n')

f_info = inspect(flatpak_path)
n_info = inspect(native_path)

if f_info['factor'] is None and n_info['factor'] is None:
    print('OK')
    sys.exit(0)
if f_info['factor'] == n_info['factor']:
    print('OK')
    sys.exit(0)

if f_info['factor'] is not None and n_info['factor'] is None:
    if n_info['foreign']:
        print('OK')
        sys.exit(0)
    src_factor, dst_path = f_info['factor'], native_path
elif n_info['factor'] is not None and f_info['factor'] is None:
    if f_info['foreign']:
        print('OK')
        sys.exit(0)
    src_factor, dst_path = n_info['factor'], flatpak_path
else:
    if f_info['mtime'] >= n_info['mtime']:
        src_factor, dst_path = f_info['factor'], native_path
    else:
        src_factor, dst_path = n_info['factor'], flatpak_path

if check_only:
    print(f'DRIFT:{dst_path}:{src_factor}')
else:
    apply_factor(dst_path, src_factor)
    print(f'SYNCED:{dst_path}:{src_factor}')
PY
        )"
        case "$sync_status" in
            OK)
                echo "OK: Brave smooth-scroll flags are in sync"
                ;;
            DRIFT:*)
                record_issue "Brave smooth-scroll flags differ (${sync_status#DRIFT:})"
                ;;
            SYNCED:*)
                record_healed "Synced Brave smooth-scroll flags (${sync_status#SYNCED:})"
                ;;
        esac
    fi
}

query_dbus_string() {
    local dest="$1" path="$2" method="$3"
    command -v gdbus >/dev/null 2>&1 || { echo ""; return 0; }
    local out
    out="$(gdbus call --system --dest "$dest" --object-path "$path" --method "$method" 2>/dev/null || true)"
    sed -n "s/^('\([^']*\)',)$/\1/p" <<< "$out"
}

# 3. Check power, swap, and disk health
check_power_and_disk() {
    local critical_action="${PEAR_UP_TEST_CRITICAL_ACTION:-$(query_dbus_string org.freedesktop.UPower /org/freedesktop/UPower org.freedesktop.UPower.GetCriticalAction)}"
    local can_hibernate="${PEAR_UP_TEST_CAN_HIBERNATE:-$(query_dbus_string org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager.CanHibernate)}"
    local can_sth="${PEAR_UP_TEST_CAN_STH:-$(query_dbus_string org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager.CanSuspendThenHibernate)}"

    local mem_kb disk_swap_kb
    mem_kb="$(awk '/^MemTotal:/ { print $2; exit }' "$PROC_MEMINFO" 2>/dev/null || echo 0)"
    disk_swap_kb="$(awk 'NR > 1 && $1 !~ /^\/dev\/zram/ { sum += $3 } END { printf "%.0f\n", sum + 0 }' "$PROC_SWAPS" 2>/dev/null || echo 0)"

    if [[ "$critical_action" == "Sleep" && "$can_hibernate" != "yes" ]]; then
        record_issue "UPower CriticalAction is Sleep while hibernation is unavailable (risk of silent 0% power-off). Open Pear Up → General → On Battery."
        notify_user "Pear Up: Critical Battery Risk" \
            "Critical battery action is Sleep without hibernation. Open Pear Up → General → On Battery to configure safe critical battery protection."
    else
        echo "OK: critical battery action (${critical_action:-unknown}, CanHibernate=${can_hibernate:-unknown})"
    fi

    if [[ "$can_sth" == "yes" && "$mem_kb" -gt 0 ]] && (( disk_swap_kb * 100 < mem_kb * 95 )); then
        local swap_gib mem_gib
        swap_gib="$(awk -v k="$disk_swap_kb" 'BEGIN { printf "%.1f", k / 1048576 }')"
        mem_gib="$(awk -v k="$mem_kb" 'BEGIN { printf "%.1f", k / 1048576 }')"
        record_issue "Suspend-then-hibernate is enabled but active disk swap (${swap_gib} GiB) is below 95% of RAM (${mem_gib} GiB)."
        notify_user "Pear Up: Undersized Swapfile" \
            "Suspend-then-hibernate is enabled with ${swap_gib} GiB disk swap for ${mem_gib} GiB RAM. Enlarge swap or disable closed-lid hibernate in Pear Up → General → On Battery."
    else
        echo "OK: hibernate swap check (CanSuspendThenHibernate=${can_sth:-unknown}, swap=${disk_swap_kb} KiB, RAM=${mem_kb} KiB)"
    fi

    local free_kib="${PEAR_UP_TEST_FREE_KIB:-}"
    if [[ -z "$free_kib" ]]; then
        free_kib="$(df -Pk "$HOME_DIR" 2>/dev/null | awk 'NR == 2 { print $4 }')"
    fi
    if [[ -n "$free_kib" && "$free_kib" =~ ^[0-9]+$ ]] && (( free_kib < MIN_FREE_HOME_KIB )); then
        local free_gib
        free_gib="$(awk -v k="$free_kib" 'BEGIN { printf "%.1f", k / 1048576 }')"
        record_issue "Low disk space in $HOME_DIR: ${free_gib} GiB free (< 10 GiB)."
        notify_user "Pear Up: Low Disk Space" \
            "Only ${free_gib} GiB free in your home directory. Free up space to avoid session or update failures."
    else
        echo "OK: home directory free space (${free_kib:-unknown} KiB)"
    fi
}

SHELL_MAJOR="$(detect_shell_major)"
check_extensions "$SHELL_MAJOR"
reconcile_user_configs
check_power_and_disk

if [[ "${#ISSUES[@]}" -eq 0 && "${#HEALED[@]}" -eq 0 ]]; then
    echo "SUMMARY: Healthy"
elif [[ "${#ISSUES[@]}" -eq 0 ]]; then
    echo "SUMMARY: Healed ${#HEALED[@]} item(s)"
else
    echo "SUMMARY: ${#ISSUES[@]} issue(s) found (${#HEALED[@]} healed)"
fi
