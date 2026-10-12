#!/bin/bash

source "$CONFIG_DIR/colors.sh"

# Remove old alias-based item if it exists
sketchybar --remove volume_alias 2>/dev/null || true

sketchybar --add item volume right \
    --set volume icon.font="$FONT:Regular:16.0" \
    icon.padding_left=0 \
    icon.padding_right=0 \
    label.padding_left=0 \
    label.padding_right=0 \
    background.padding_left=10 \
    background.padding_right=10 \
    script="$PLUGIN_DIR/volume.sh" \
    update_freq=5 \
    updates=on
