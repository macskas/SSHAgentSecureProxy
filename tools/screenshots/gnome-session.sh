#!/bin/bash
# Runs inside dbus-run-session: a headless GNOME Shell (Ubuntu mode, dock and
# appindicator) with its own HOME and XDG dirs, then the given command.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
WORK=$1
shift

B=$(mktemp -d "${TMPDIR:-/tmp}/sasp-gnome-XXXXXX")
echo "$B" > "$WORK/gnome-tmpdir"
mkdir -p "$B/home" "$B/config" "$B/data/gnome-shell/extensions" "$B/data/applications" "$B/run"
chmod 700 "$B/run"
cp -r "$HERE/shell-extension/shotunsafe@local" "$B/data/gnome-shell/extensions/"

export HOME="$B/home" XDG_CONFIG_HOME="$B/config" XDG_DATA_HOME="$B/data" XDG_RUNTIME_DIR="$B/run"
export XDG_CURRENT_DESKTOP=ubuntu:GNOME XDG_SESSION_TYPE=wayland GSETTINGS_BACKEND=keyfile
unset DISPLAY WAYLAND_DISPLAY SSH_AUTH_SOCK
dbus-update-activation-environment HOME XDG_CONFIG_HOME XDG_DATA_HOME XDG_RUNTIME_DIR XDG_CURRENT_DESKTOP XDG_SESSION_TYPE GSETTINGS_BACKEND WAYLAND_DISPLAY=wl-shot

gsettings set org.gnome.shell enabled-extensions "['shotunsafe@local','ubuntu-dock@ubuntu.com','ubuntu-appindicators@ubuntu.com']"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
gsettings set org.gnome.shell.extensions.dash-to-dock show-mounts false
gsettings set org.gnome.desktop.interface color-scheme "${SHOT_SCHEME:-default}"

printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=SSHAgentSecureUI' \
    "Exec=$REPO/node_modules/.bin/electron $REPO" "Icon=$REPO/app/resources/agent-icon-default.png" \
    'Terminal=false' 'Categories=Utility;' 'StartupWMClass=ssh-agent-secure-ui' \
    > "$B/data/applications/ssh-agent-secure-ui.desktop"

gnome-shell --headless --wayland --no-x11 --mode=ubuntu --virtual-monitor 1600x1000 --wayland-display=wl-shot > "$WORK/gnome-shell.log" 2>&1 &
SHELL_PID=$!
for _ in $(seq 1 150); do
    gdbus call --session -t 2 -d org.gnome.Shell -o /org/gnome/Shell -m org.gnome.Shell.Eval '"ok"' 2>/dev/null | grep -q "(true" && break
    sleep 0.2
done

WAYLAND_DISPLAY=wl-shot /usr/libexec/xdg-desktop-portal-gnome > "$WORK/portal-gnome.log" 2>&1 &
PORTAL_GNOME=$!
for _ in $(seq 1 30); do
    gdbus call --session -d org.freedesktop.DBus -o /org/freedesktop/DBus -m org.freedesktop.DBus.NameHasOwner org.freedesktop.impl.portal.desktop.gnome 2>/dev/null | grep -q true && break
    sleep 0.3
done
WAYLAND_DISPLAY=wl-shot /usr/libexec/xdg-desktop-portal --replace > "$WORK/portal.log" 2>&1 &
PORTAL=$!
sleep 1

WAYLAND_DISPLAY=wl-shot "$@"
STATUS=$?

kill $PORTAL $PORTAL_GNOME $SHELL_PID 2>/dev/null
wait $SHELL_PID 2>/dev/null
for _ in 1 2 3 4 5; do
    sleep 1
    chmod -R u+w "${B:?}" 2>/dev/null
    rm -rf "${B:?}" 2>/dev/null && [ ! -e "$B" ] && break
done
exit $STATUS
