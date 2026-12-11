#!/bin/sh
[ "$#" -eq 1 ] && [ -n "$1" ] || exit 0

/usr/bin/qlmanage -p "$1" >/dev/null &
preview_pid=$!

# qlmanage can open its window behind the terminal. Activate that exact process
# once macOS has registered it as an app, without requiring Accessibility access.
/usr/bin/osascript -l JavaScript - "$preview_pid" <<'JXA'
ObjC.import('AppKit');

function run(args) {
    const pid = Number(args[0]);
    for (let attempt = 0; attempt < 20; attempt++) {
        const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
        if (!app.isNil() && (app.active || app.activateWithOptions($.NSApplicationActivateAllWindows))) {
            return;
        }
        delay(0.1);
    }
}
JXA

wait "$preview_pid"
