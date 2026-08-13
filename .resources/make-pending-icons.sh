#!/bin/bash
#
# Regenerates the numbered tray icons from agent-icon-default.png.
# The badge is deliberately large: at a 22px tray size a smaller one is not
# readable. Two characters do not fit either, so anything above 9 gets a plus.
#
# needs imagemagick and the DejaVu fonts

set -e

SCRIPT_DIR=$(dirname "$(readlink -f "$0")")
RES_DIR="$SCRIPT_DIR/../app/resources"
BASE="$RES_DIR/agent-icon-default.png"

BADGE=340
FONT=DejaVu-Sans-Bold
RED="#EC4141"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

render() {
    local text="$1" pointsize="$2" offset="$3" out="$4"
    convert -size ${BADGE}x${BADGE} xc:none -fill "$RED" \
        -draw "circle $((BADGE/2)),$((BADGE/2)) $((BADGE/2)),3" "$TMP/badge.png"
    convert "$TMP/badge.png" -font "$FONT" -pointsize "$pointsize" -fill white \
        -gravity center -annotate +0+${offset} "$text" "$TMP/badge-text.png"
    convert "$BASE" "$TMP/badge-text.png" -geometry +$((512 - BADGE - 4))+4 -composite "$out"
    echo "  $(basename "$out")"
}

for n in 1 2 3 4 5 6 7 8 9; do
    render "$n" 230 8 "$RES_DIR/agent-icon-pending-$n.png"
done
render "+" 250 10 "$RES_DIR/agent-icon-pending-more.png"
