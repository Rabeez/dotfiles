#!/bin/bash

# Required parameters:
# @raycast.schemaVersion 1
# @raycast.title open-keychron-launcher
# @raycast.mode silent

# Optional parameters:
# @raycast.icon 🤖

open -na "Google Chrome" --args --app="https://launcher.keychron.com" --window-size=1280,720 --window-position=100,100 && osascript -e 'tell application "Google Chrome" to activate'
