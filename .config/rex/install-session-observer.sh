#!/bin/sh
# Build and register the local Rex selection observer for this login user.
set -eu
if [ "${1-}" = --help ]; then
  printf 'Usage: %s\nBuild the Rex session observer and start its login agent.\n' "$0"
  exit 0
fi
if [ "$#" -ne 0 ] || [ "$(uname -s)" != Darwin ]; then
  printf 'Run this installer on macOS without arguments.\n' >&2
  exit 2
fi
source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
label=local.rex.session-observer
support="$HOME/Library/Application Support/$label"
agent="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
mkdir -p "$support" "$HOME/Library/LaunchAgents"
work=$(mktemp -d "$support/install.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
/usr/bin/xcrun swiftc "$source_dir/session-observer.swift" -o "$work/rex-session-observer"
/usr/bin/plutil -create xml1 "$work/agent.plist"
/usr/bin/plutil -insert Label -string "$label" "$work/agent.plist"
/usr/bin/plutil -insert ProgramArguments -xml '<array/>' "$work/agent.plist"
/usr/bin/plutil -insert ProgramArguments.0 -string "$support/rex-session-observer" "$work/agent.plist"
/usr/bin/plutil -insert RunAtLoad -bool YES "$work/agent.plist"
/usr/bin/plutil -insert StandardErrorPath -string "$support/observer.log" "$work/agent.plist"
/usr/bin/plutil -lint "$work/agent.plist"
if /bin/launchctl print "$domain/$label" >/dev/null 2>&1; then
  /bin/launchctl bootout "$domain/$label"
fi
mv -f "$work/rex-session-observer" "$support/rex-session-observer"
mv -f "$work/agent.plist" "$agent"
/bin/launchctl bootstrap "$domain" "$agent"
printf 'Observer installed. Allow Accessibility and Automation → Rex for:\n%s\n' "$support/rex-session-observer"
