#!/usr/bin/env bash
# Privileged helper for Pear Up's Mac-like power protection settings.
#
# Invoked via pkexec from Pear Up Preferences (General → On Battery) — never
# from the GNOME Shell extension itself. Accepts only a small set of fixed
# subcommands and writes fixed drop-in templates under /etc.
#
#   pear-up-power-helper.sh apply-critical
#   pear-up-power-helper.sh remove-critical
#   pear-up-power-helper.sh enable-lid-hibernate
#   pear-up-power-helper.sh disable-lid-hibernate
set -euo pipefail

PATH="/usr/sbin:/usr/bin:/sbin:/bin"
umask 022

UPOWER_DROPIN="/etc/UPower/UPower.conf.d/50-pear-up-critical.conf"
SLEEP_DROPIN="/etc/systemd/sleep.conf.d/95-pear-up-sleep.conf"
LOGIND_DROPIN="/etc/systemd/logind.conf.d/95-pear-up-lid.conf"

die() {
    echo "pear-up-power-helper: $*" >&2
    exit 1
}

require_root() {
    if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
        die "must run as root (invoke via pkexec)"
    fi
}

read_mem_total_kb() {
    awk '/^MemTotal:/ { print $2; exit }' /proc/meminfo 2>/dev/null || echo 0
}

read_disk_swap_kb() {
    awk 'NR > 1 && $1 !~ /^\/dev\/zram/ { sum += $3 } END { printf "%.0f\n", sum + 0 }' /proc/swaps 2>/dev/null || echo 0
}

apply_critical() {
    require_root
    mkdir -p /etc/UPower/UPower.conf.d
    cat > "$UPOWER_DROPIN" <<'EOF'
# Managed by Pear Up (General → On Battery → Critical Battery Protection)
[UPower]
CriticalPowerAction=Hibernate
PercentageCritical=10.0
PercentageAction=5.0
EOF
    systemctl restart upower.service
}

remove_critical() {
    require_root
    rm -f "$UPOWER_DROPIN"
    systemctl restart upower.service
}

enable_lid_hibernate() {
    require_root
    local mem_kb disk_swap_kb
    mem_kb="$(read_mem_total_kb)"
    disk_swap_kb="$(read_disk_swap_kb)"
    if [[ -z "$mem_kb" || "$mem_kb" -le 0 ]]; then
        die "could not determine total RAM from /proc/meminfo"
    fi
    if (( disk_swap_kb * 100 < mem_kb * 95 )); then
        local swap_gib mem_gib
        swap_gib="$(awk -v k="$disk_swap_kb" 'BEGIN { printf "%.1f", k / 1048576 }')"
        mem_gib="$(awk -v k="$mem_kb" 'BEGIN { printf "%.1f", k / 1048576 }')"
        die "active disk swap (${swap_gib} GiB) is less than 95% of RAM (${mem_gib} GiB); refusing to enable closed-lid hibernate"
    fi

    local conf
    for conf in /etc/systemd/sleep.conf.d/*.conf; do
        [[ -f "$conf" && "$conf" != "$SLEEP_DROPIN" ]] || continue
        if grep -qEi '^[[:space:]]*AllowHibernation[[:space:]]*=[[:space:]]*no\b' "$conf"; then
            die "hibernation is locked off by $(basename "$conf"); remove that safe-sleep lock first"
        fi
    done

    mkdir -p /etc/systemd/sleep.conf.d /etc/systemd/logind.conf.d
    cat > "$SLEEP_DROPIN" <<'EOF'
# Managed by Pear Up (General → On Battery → Closed-Lid Hibernate)
[Sleep]
AllowSuspendThenHibernate=yes
AllowHibernation=yes
HibernateDelaySec=2h
EOF
    cat > "$LOGIND_DROPIN" <<'EOF'
# Managed by Pear Up (General → On Battery → Closed-Lid Hibernate)
[Login]
HandleLidSwitch=suspend-then-hibernate
HandleLidSwitchExternalPower=suspend-then-hibernate
SleepOperation=suspend-then-hibernate suspend
EOF
    systemctl reload systemd-logind.service
}

disable_lid_hibernate() {
    require_root
    rm -f "$SLEEP_DROPIN" "$LOGIND_DROPIN"
    systemctl reload systemd-logind.service
}

if [[ $# -ne 1 ]]; then
    die "usage: $0 {apply-critical|remove-critical|enable-lid-hibernate|disable-lid-hibernate}"
fi

case "$1" in
    apply-critical)
        apply_critical
        ;;
    remove-critical)
        remove_critical
        ;;
    enable-lid-hibernate)
        enable_lid_hibernate
        ;;
    disable-lid-hibernate)
        disable_lid_hibernate
        ;;
    *)
        die "unknown subcommand: $1"
        ;;
esac
