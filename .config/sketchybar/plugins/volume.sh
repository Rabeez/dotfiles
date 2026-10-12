#!/bin/bash

source "$CONFIG_DIR/icons.sh"
source "$CONFIG_DIR/colors.sh"

VOLUME=$(osascript -e 'output volume of (get volume settings)')
MUTED=$(osascript -e 'output muted of (get volume settings)')

if [ "$MUTED" = "true" ]; then
    ICON=$VOLUME_0
    COLOR=$RED
elif [ "$VOLUME" -ge 70 ]; then
    ICON=$VOLUME_100
    COLOR=$WHITE
elif [ "$VOLUME" -ge 40 ]; then
    ICON=$VOLUME_66
    COLOR=$WHITE
elif [ "$VOLUME" -ge 10 ]; then
    ICON=$VOLUME_33
    COLOR=$WHITE
else
    ICON=$VOLUME_10
    COLOR=$WHITE
fi

sketchybar --set "$NAME" icon="$ICON" icon.color="$COLOR" 
