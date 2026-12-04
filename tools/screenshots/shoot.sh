#!/bin/bash
# Usage: tools/screenshots/shoot.sh [outdir] [--install]
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
OUT=""
INSTALL=0
for arg in "$@"; do
    case "$arg" in
        --install) INSTALL=1 ;;
        *) OUT=$arg ;;
    esac
done
OUT=$(mkdir -p "${OUT:-$REPO/dist/screenshots}" && cd "${OUT:-$REPO/dist/screenshots}" && pwd)
WORK="$OUT/work"
mkdir -p "$WORK"

missing=""
for tool in xvfb-run gnome-shell dbus-run-session gdbus gsettings alacritty convert ssh ssh-agent ssh-add ssh-keygen; do
    command -v "$tool" > /dev/null || missing="$missing $tool"
done
[ -x /usr/sbin/sshd ] || missing="$missing sshd"
[ -x /usr/libexec/xdg-desktop-portal-gnome ] || missing="$missing xdg-desktop-portal-gnome"
[ -x "$REPO/node_modules/.bin/electron" ] || missing="$missing node_modules(npm install)"
if [ -n "$missing" ]; then
    echo "missing:$missing" >&2
    exit 1
fi

echo "== app pages (Xvfb)"
xvfb-run -a -s '-screen 0 1600x1100x24' node "$HERE/scene.js" pages "$OUT" > "$WORK/pages.log" 2>&1

for scheme in default prefer-dark; do
    suffix=""
    [ "$scheme" = prefer-dark ] && suffix="-dark"
    echo "== desktop ($scheme, headless GNOME Shell)"
    SHOT_SCHEME=$scheme SHOT_SUFFIX=$suffix dbus-run-session -- "$HERE/gnome-session.sh" "$WORK" \
        node "$HERE/scene.js" desktop "$WORK" > "$WORK/desktop$suffix.log" 2>&1
    leftover=$(cat "$WORK/gnome-tmpdir" 2>/dev/null || true)
    case "$leftover" in
        */sasp-gnome-??????)
            for _ in $(seq 1 10); do
                [ -d "$leftover" ] || break
                chmod -R u+w "${leftover:?}" 2>/dev/null || true
                rm -rf "${leftover:?}" 2>/dev/null || sleep 1
            done ;;
    esac
    cp "$WORK/gnome-notification$suffix.png" "$OUT/notification-with-ui$suffix.png"
    cp "$WORK/tray-menu-open$suffix.png" "$OUT/"
    convert "$WORK/bypass-prompt$suffix.png" -bordercolor '#888' -border 1 "$OUT/bypass-prompt$suffix.png"
    convert "$WORK/gnome-notification$suffix.png" -crop 80x84+0+408 +repage -filter point -resize 250% "$OUT/dock-badge$suffix.png"
done
convert "$WORK/gnome-terminal.png" -bordercolor '#555' -border 1 "$OUT/ssh-add-list-masked-keys.png"

ls "$OUT"/*.png
if [ "$INSTALL" = 1 ]; then
    cp "$OUT"/*.png "$REPO/.github/screenshots/"
    echo "installed into .github/screenshots/"
fi
