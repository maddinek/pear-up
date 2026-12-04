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

    # Reconcile Firefox user.js multiplier + browser/Electron .desktop & autostart scroll flags
    local is_real_home="true"
    [[ -n "${PEAR_UP_HOME:-}" ]] && is_real_home="false"
    local scroll_out
    scroll_out="$(python3 - "$HOME_DIR" "$CONFIG_DIR" "$CHECK_ONLY" "$is_real_home" <<'PY'
import configparser, json, os, re, shutil, subprocess, sys

home_dir, config_dir = sys.argv[1], sys.argv[2]
check_only = sys.argv[3] == 'true'
is_real_home = sys.argv[4] == 'true'

SCROLL_EXEC_KEY = 'X-Pear-Up-Scroll-Exec'
SCROLL_SEEDED_KEY = 'X-Pear-Up-Seeded'
SCROLL_WMCLASS_KEY = 'X-Pear-Up-StartupWMClass'
FEATURE = 'WaylandUnscaledTouchpadScrolling'
OWN_UNSCALED_RE = re.compile(r'\s+--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/([0-9.]+)(?=\s|$)')
OWN_OZONE_RE = re.compile(r'\s+--ozone-platform=(?:x11|wayland)(?=\s|$)')
EXTRACT_FACTOR_RE = re.compile(r'--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/([0-9.]+)(?=\s|$)')
FLAG_LINE_RE = re.compile(r'^--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/([0-9.]+)$', re.M)
FOREIGN_FEATURES_RE = re.compile(r'(?:^|\s)--enable-features[=\s]')

def read_text(path):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return f.read()
    except OSError:
        return None

def write_text(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)

# 1. Compute expected scroll level & Firefox multiplier
scroll_lua = read_text(os.path.join(config_dir, 'libinput', 'plugins', '10-pear-up-scroll-acceleration.lua'))
scroll_level = 1.0
if scroll_lua and 'Pear Up' in scroll_lua:
    if re.search(r'^local ENGINE = true$', scroll_lua, re.M):
        scroll_level = 0.34
    else:
        m = re.search(r'^local SPEED = ([0-9.]+)$', scroll_lua, re.M)
        if m:
            try:
                v = float(m.group(1))
                if v > 0:
                    scroll_level = v
            except ValueError:
                pass

mac_scale = round(8.8 / (10.5 * scroll_level), 2)
expected_ff_mult = f'{mac_scale * 10:.1f}'

ff_roots = [
    os.path.join(home_dir, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'),
    os.path.join(home_dir, '.var', 'app', 'org.mozilla.firefox', 'config', 'mozilla', 'firefox'),
    os.path.join(home_dir, '.mozilla', 'firefox'),
    os.path.join(home_dir, '.config', 'mozilla', 'firefox'),
]
FF_BEGIN = '// Pear Up: macOS momentum (Keyboard → Trackpad). Switch it off there to remove these lines.'
FF_END = '// Pear Up: end of macOS momentum'
FF_MULT_PREFIX = 'user_pref("apz.gtk.pangesture.pixel_delta_mode_multiplier", '
FF_DESIRED = f'{FF_MULT_PREFIX}"{expected_ff_mult}");'

for root in ff_roots:
    ini_path = os.path.join(root, 'profiles.ini')
    if not os.path.isfile(ini_path):
        continue
    cp = configparser.RawConfigParser()
    try:
        cp.read(ini_path, encoding='utf-8')
    except Exception:
        continue
    for sec in cp.sections():
        if not sec.startswith('Profile') or not cp.has_option(sec, 'Path'):
            continue
        rel = cp.get(sec, 'Path')
        is_rel = cp.get(sec, 'IsRelative', fallback='1') != '0'
        prof_dir = os.path.join(root, rel) if is_rel else rel
        user_js = os.path.join(prof_dir, 'user.js')
        txt = read_text(user_js)
        if not txt:
            continue
        lines = txt.split('\n')
        if FF_BEGIN not in lines:
            continue
        b = lines.index(FF_BEGIN)
        try:
            e = lines.index(FF_END, b)
        except ValueError:
            continue
        changed = False
        for idx in range(b + 1, e):
            if lines[idx].startswith(FF_MULT_PREFIX) and lines[idx] != FF_DESIRED:
                lines[idx] = FF_DESIRED
                changed = True
        if changed:
            if check_only:
                print(f'FF_DRIFT:{user_js}:{expected_ff_mult}')
            else:
                write_text(user_js, '\n'.join(lines))
                print(f'FF_HEALED:{user_js}:{expected_ff_mult}')
        else:
            print(f'FF_OK:{user_js}')

# 2. Discover browser & Electron desktop/autostart scroll targets
def parse_sections(lines):
    secs = []
    i = 0
    while i < len(lines):
        t = lines[i].strip()
        if not (t.startswith('[') and t.endswith(']')):
            i += 1
            continue
        start = i
        end = len(lines) - 1
        for j in range(i + 1, len(lines)):
            tj = lines[j].strip()
            if tj.startswith('[') and tj.endswith(']'):
                end = j - 1
                break
        ex = ours = seeded = -1
        for j in range(start + 1, end + 1):
            if ex < 0 and lines[j].startswith('Exec='):
                ex = j
            elif ours < 0 and lines[j].startswith(SCROLL_EXEC_KEY + '='):
                ours = j
            elif seeded < 0 and lines[j].startswith(SCROLL_SEEDED_KEY + '='):
                seeded = j
        secs.append({'header': t, 'start': start, 'end': end, 'exec': ex, 'ours': ours, 'seeded': seeded})
        i = end + 1
    return secs

def inspect_desktop(text):
    if text is None:
        return {'exists': False, 'managed': False, 'foreign': False, 'factor': None}
    lines = text.split('\n')
    secs = parse_sections(lines)
    main = next((s for s in secs if s['header'] == '[Desktop Entry]'), None)
    if not main or main['exec'] < 0:
        return {'exists': True, 'managed': False, 'foreign': True, 'factor': None}
    exec_line = lines[main['exec']][len('Exec='):]
    if main['ours'] >= 0:
        m = EXTRACT_FACTOR_RE.search(exec_line)
        return {'exists': True, 'managed': True, 'foreign': False, 'factor': m.group(1) if m else None}
    stripped = OWN_UNSCALED_RE.sub('', exec_line)
    if FOREIGN_FEATURES_RE.search(stripped):
        return {'exists': True, 'managed': False, 'foreign': True, 'factor': None}
    m = EXTRACT_FACTOR_RE.search(exec_line)
    if m:
        return {'exists': True, 'managed': True, 'foreign': False, 'factor': m.group(1)}
    return {'exists': True, 'managed': False, 'foreign': False, 'factor': None}

def insert_flags(clean_exec, flags_str):
    if not flags_str:
        return clean_exec
    fm = re.match(r'^((?:"(?:[^"\\]|\\.)*"|\S*flatpak)\s+run\b(?:\s+--[^\s]+)*\s+([A-Za-z0-9_.-]+\.[A-Za-z0-9_.-]+))(.*)$', clean_exec)
    if fm:
        return f'{fm.group(1)} {flags_str}{fm.group(3)}'
    pm = re.match(r'^"(?:[^"\\]|\\.)*"', clean_exec) if clean_exec.startswith('"') else re.match(r'^\S+', clean_exec)
    if not pm:
        return clean_exec
    prog = pm.group(0)
    return f'{prog} {flags_str}{clean_exec[len(prog):]}'

def rewrite_desktop(text, desired_flags, strip_ozone=False, mark_seeded=False, x11_wm=None):
    lines = text.split('\n')
    secs = parse_sections(lines)
    main = next((s for s in secs if s['header'] == '[Desktop Entry]'), None)
    if not main or main['exec'] < 0:
        return text, True
    for s in secs:
        if s['exec'] < 0 or s['ours'] >= 0:
            continue
        raw = lines[s['exec']][len('Exec='):]
        if FOREIGN_FEATURES_RE.search(OWN_UNSCALED_RE.sub('', raw)):
            return text, True
    for s in reversed(secs):
        if s['exec'] < 0:
            continue
        if s['ours'] >= 0:
            orig = lines[s['ours']][len(SCROLL_EXEC_KEY) + 1:]
        else:
            orig = OWN_UNSCALED_RE.sub('', lines[s['exec']][len('Exec='):])
            if strip_ozone:
                orig = OWN_OZONE_RE.sub('', orig)
        lines[s['exec']] = f'Exec={insert_flags(orig, desired_flags)}'
        if s['ours'] >= 0:
            lines[s['ours']] = f'{SCROLL_EXEC_KEY}={orig}'
        else:
            lines.insert(s['exec'] + 1, f'{SCROLL_EXEC_KEY}={orig}')
    main_now = next((s for s in parse_sections(lines) if s['header'] == '[Desktop Entry]'), None)
    if main_now:
        wm_idx = saved_wm_idx = -1
        for j in range(main_now['start'] + 1, main_now['end'] + 1):
            if wm_idx < 0 and lines[j].startswith('StartupWMClass='):
                wm_idx = j
            elif saved_wm_idx < 0 and lines[j].startswith(SCROLL_WMCLASS_KEY + '='):
                saved_wm_idx = j
        want_x11_wm = (desired_flags == '--ozone-platform=x11' and bool(x11_wm))
        if want_x11_wm and wm_idx >= 0:
            orig_wm = lines[saved_wm_idx][len(SCROLL_WMCLASS_KEY) + 1:] if saved_wm_idx >= 0 else lines[wm_idx][len('StartupWMClass='):]
            if orig_wm != x11_wm:
                lines[wm_idx] = f'StartupWMClass={x11_wm}'
                if saved_wm_idx >= 0:
                    lines[saved_wm_idx] = f'{SCROLL_WMCLASS_KEY}={orig_wm}'
                else:
                    lines.insert(wm_idx + 1, f'{SCROLL_WMCLASS_KEY}={orig_wm}')
        elif saved_wm_idx >= 0:
            orig_wm = lines[saved_wm_idx][len(SCROLL_WMCLASS_KEY) + 1:]
            if wm_idx >= 0:
                lines[wm_idx] = f'StartupWMClass={orig_wm}'
            del lines[saved_wm_idx]
    if mark_seeded:
        updated_main = next((s for s in parse_sections(lines) if s['header'] == '[Desktop Entry]'), None)
        if updated_main and updated_main['seeded'] < 0:
            ins_at = updated_main['ours'] + 1 if updated_main['ours'] >= 0 else updated_main['exec'] + 1
            lines.insert(ins_at, f'{SCROLL_SEEDED_KEY}=true')
    return '\n'.join(lines), False

cache_dir = os.environ.get('XDG_CACHE_HOME') or os.path.join(home_dir, '.cache')
cache_file = os.path.join(cache_dir, 'pear-up', 'electron-scroll-cache.json')
try:
    probe_cache = json.loads(read_text(cache_file) or '{}')
    if not isinstance(probe_cache, dict):
        probe_cache = {}
except Exception:
    probe_cache = {}
cache_dirty = False

def supports_unscaled(bin_path, inner_bin=None):
    global cache_dirty
    try:
        st = os.stat(bin_path)
        sig = f'{st.st_size}:{int(st.st_mtime)}'
    except OSError:
        return False
    entry = probe_cache.get(bin_path)
    if isinstance(entry, dict) and entry.get('sig') == sig and isinstance(entry.get('supports'), bool):
        return entry['supports']
    ok = False
    if bin_path.endswith('.AppImage') and inner_bin and shutil.which('unsquashfs'):
        try:
            off_res = subprocess.run([bin_path, '--appimage-offset'], capture_output=True, text=True, timeout=5)
            off = off_res.stdout.strip()
            if off.isdigit():
                p1 = subprocess.Popen(['unsquashfs', '-o', off, '-cat', bin_path, inner_bin],
                                      stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                p2 = subprocess.Popen(['grep', '-Fq', FEATURE], stdin=p1.stdout,
                                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                p1.stdout.close()
                p2.wait(timeout=15)
                p1.wait(timeout=5)
                ok = (p2.returncode == 0)
        except Exception:
            ok = False
    else:
        try:
            res = subprocess.run(['grep', '-Fq', FEATURE, bin_path],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
            ok = (res.returncode == 0)
        except Exception:
            ok = False
    probe_cache[bin_path] = {'sig': sig, 'supports': ok}
    cache_dirty = True
    return ok

apps_dir = os.path.join(home_dir, '.local', 'share', 'applications')
autostart_dir = os.path.join(config_dir, 'autostart')

ELECTRON_APPS = [
    {'name': 'Claude', 'desktops': ['com.anthropic.Claude.desktop'], 'system': [], 'autostarts': [],
     'bins': ['.local/opt/claude-desktop/current/app/claude-desktop', '/opt/Claude/claude-desktop'], 'inner': None},
    {'name': 'Vesktop', 'desktops': ['dev.vencord.Vesktop.desktop'],
     'system': ['/var/lib/flatpak/exports/share/applications/dev.vencord.Vesktop.desktop',
                '.local/share/flatpak/exports/share/applications/dev.vencord.Vesktop.desktop'],
     'autostarts': [],
     'bins': ['/var/lib/flatpak/app/dev.vencord.Vesktop/current/active/files/bin/vesktop/vesktop.bin',
              '.local/share/flatpak/app/dev.vencord.Vesktop/current/active/files/bin/vesktop/vesktop.bin'], 'inner': None},
    {'name': '1Password', 'desktops': ['com.onepassword.OnePassword.desktop', '1password.desktop'],
     'system': ['/usr/share/applications/com.onepassword.OnePassword.desktop', '/usr/share/applications/1password.desktop'],
     'autostarts': ['com.onepassword.OnePassword.desktop'],
     'bins': ['/opt/1Password/1password', '/usr/lib/opt/1Password/1password'], 'inner': None,
     'x11_wm': 'com.onepassword.OnePassword'},
    {'name': 'Cursor', 'desktops': ['cursor.desktop', 'cursor-url-handler.desktop'],
     'system': ['/usr/share/applications/cursor.desktop'], 'autostarts': [],
     'bins': ['Applications/cursor.AppImage', '/usr/share/cursor/cursor'], 'inner': 'usr/bin/cursor'},
    {'name': 'Antigravity', 'desktops': ['antigravity-app.desktop'], 'system': [], 'autostarts': [],
     'bins': ['.local/opt/antigravity-app/antigravity'], 'inner': None,
     'x11_wm': 'antigravity'},
    {'name': 'Antigravity IDE', 'desktops': ['antigravity-ide.desktop'], 'system': [], 'autostarts': [],
     'bins': ['.local/opt/antigravity-ide/antigravity-ide'], 'inner': None},
]

def resolve_path(p):
    return p if p.startswith('/') else os.path.join(home_dir, p)

electron_targets = []
for app in ELECTRON_APPS:
    bins = [resolve_path(b) for b in app['bins'] if is_real_home or not b.startswith('/')]
    bin_path = next((b for b in bins if os.path.isfile(b)), None)
    if not bin_path:
        continue
    seeds = [resolve_path(s) for s in app['system'] if is_real_home or not s.startswith('/')]
    seed = next((s for s in seeds if os.path.isfile(s)), None)
    seed_base = os.path.basename(seed) if seed else None
    matched_primary = False
    for dname in app['desktops']:
        upath = os.path.join(apps_dir, dname)
        if os.path.isfile(upath):
            electron_targets.append({'name': app['name'], 'path': upath, 'seed': None, 'bin': bin_path, 'inner': app['inner'], 'x11_wm': app.get('x11_wm')})
            if dname == seed_base or not seed_base:
                matched_primary = True
    if not matched_primary and seed and seed_base:
        electron_targets.append({'name': app['name'], 'path': os.path.join(apps_dir, seed_base), 'seed': seed, 'bin': bin_path, 'inner': app['inner'], 'x11_wm': app.get('x11_wm')})
    for aname in app['autostarts']:
        apath = os.path.join(autostart_dir, aname)
        if os.path.isfile(apath):
            electron_targets.append({'name': f"{app['name']} (autostart)", 'path': apath, 'seed': None, 'bin': bin_path, 'inner': app['inner'], 'x11_wm': None})

browser_desktops = []
for bname, dfile, sys_seed in [
    ('ChatGPT', 'chatgpt.desktop', None),
    ('Brave', 'com.brave.Browser.desktop', '/usr/share/applications/com.brave.Browser.desktop' if is_real_home else None),
    ('Brave', 'brave-browser.desktop', '/usr/share/applications/brave-browser.desktop' if is_real_home else None),
]:
    upath = os.path.join(apps_dir, dfile)
    exists = os.path.isfile(upath)
    seed = sys_seed if (not exists and sys_seed and os.path.isfile(sys_seed)) else None
    if exists or seed:
        browser_desktops.append({'name': bname, 'path': upath, 'seed': seed})

best_factor = None
best_mtime = -1.0
any_managed = False

for fp in [
    os.path.join(home_dir, '.var', 'app', 'com.brave.Browser', 'config', 'brave-flags.conf'),
    os.path.join(config_dir, 'brave-flags.conf'),
    os.path.join(home_dir, '.var', 'app', 'org.chromium.Chromium', 'config', 'chromium-flags.conf'),
    os.path.join(home_dir, '.var', 'app', 'com.google.Chrome', 'config', 'chrome-flags.conf'),
]:
    txt = read_text(fp)
    if not txt:
        continue
    m = FLAG_LINE_RE.search(txt)
    if m:
        any_managed = True
        mt = os.path.getmtime(fp) if os.path.isfile(fp) else 0.0
        if mt >= best_mtime:
            best_mtime = mt
            best_factor = m.group(1)

for t in browser_desktops + electron_targets:
    info = inspect_desktop(read_text(t['path']))
    if info['managed']:
        any_managed = True
        if info['factor'] is not None:
            mt = os.path.getmtime(t['path']) if os.path.isfile(t['path']) else 0.0
            if mt >= best_mtime:
                best_mtime = mt
                best_factor = info['factor']

if any_managed or best_factor is not None:
    factor = best_factor if best_factor is not None else f'{mac_scale:g}'
    bflag = f'--enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/{factor}'
    for t in browser_desktops:
        cur = read_text(t['path'])
        src = cur if cur is not None else read_text(t['seed'])
        if src is None:
            continue
        new_txt, skipped = rewrite_desktop(src, bflag, strip_ozone=False, mark_seeded=(cur is None))
        if skipped:
            continue
        if cur != new_txt:
            if check_only:
                print(f"DESKTOP_DRIFT:{t['name']} ({t['path']})")
            else:
                write_text(t['path'], new_txt)
                print(f"DESKTOP_HEALED:{t['name']} ({t['path']})")
        else:
            print(f"DESKTOP_OK:{t['name']}")

    for t in electron_targets:
        cur = read_text(t['path'])
        src = cur if cur is not None else read_text(t['seed'])
        if src is None:
            continue
        sup = supports_unscaled(t['bin'], t['inner'])
        eflag = f'--ozone-platform=wayland --enable-features=WaylandUnscaledTouchpadScrolling:scroll_scaling_factor/{factor}' if sup else '--ozone-platform=x11'
        new_txt, skipped = rewrite_desktop(src, eflag, strip_ozone=True, mark_seeded=(cur is None), x11_wm=t.get('x11_wm'))
        if skipped:
            continue
        if cur != new_txt:
            if check_only:
                print(f"ELECTRON_DRIFT:{t['name']} ({t['path']})")
            else:
                write_text(t['path'], new_txt)
                print(f"ELECTRON_HEALED:{t['name']} ({t['path']})")
        else:
            print(f"ELECTRON_OK:{t['name']}")

if cache_dirty and not check_only:
    try:
        write_text(cache_file, json.dumps(probe_cache, indent=2) + '\n')
    except Exception:
        pass
PY
    )"
    while IFS= read -r line; do
        case "$line" in
            FF_OK:*) echo "OK: Firefox momentum multiplier in sync (${line#FF_OK:})" ;;
            FF_DRIFT:*) record_issue "Firefox momentum multiplier differs from scroll plugin (${line#FF_DRIFT:})" ;;
            FF_HEALED:*) record_healed "Updated Firefox momentum multiplier (${line#FF_HEALED:})" ;;
            DESKTOP_OK:*) echo "OK: ${line#DESKTOP_OK:} desktop scroll flags in sync" ;;
            DESKTOP_DRIFT:*) record_issue "Browser desktop scroll flags out of sync: ${line#DESKTOP_DRIFT:}" ;;
            DESKTOP_HEALED:*) record_healed "Synced browser desktop scroll flags: ${line#DESKTOP_HEALED:}" ;;
            ELECTRON_OK:*) echo "OK: ${line#ELECTRON_OK:} Electron scroll flags in sync" ;;
            ELECTRON_DRIFT:*) record_issue "Electron scroll flags out of sync: ${line#ELECTRON_DRIFT:}" ;;
            ELECTRON_HEALED:*) record_healed "Synced Electron scroll flags: ${line#ELECTRON_HEALED:}" ;;
        esac
    done <<< "$scroll_out"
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
