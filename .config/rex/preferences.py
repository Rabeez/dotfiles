#!/usr/bin/env python3
"""Capture and restore portable Rex for macOS preferences."""

import argparse
import json
import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path

DOMAIN = "com.superlogical.rex"
SNAPSHOT = Path(__file__).resolve().with_name("preferences.json")
# Never capture whole domains: Rex also stores session IDs, cached routes,
# peer trust, permission choices, and window geometry there.
KEYS = set("""
SUAutomaticallyUpdate SUEnableAutomaticChecks SUScheduledCheckInterval
rex.agents.names-sessions rex.developer-mode-enabled
rex.server.automatic-restart-enabled rex.server.block-plugin-reload-enabled
""".split()) | {"Workspace." + name for name in """
activePaneBorderColor activePaneBorderOpacity activePaneBorderTransition
activityGrouping activityGroupingResetToPriority appearance appIcon appIconVisibility
cursorShader cursorShadersEnabled customThemes darkThemeID lightThemeID
experiments.isAdvancedAppearanceEnabled experiments.terminalGridAnchor
floatingTaskbarCorner inactivePaneFadeMode interfaceStyle launchKeyboardLayoutID
notificationPosition paneDensity paneHeaderVisibility playsProgramActivitySounds
prefersGeneratedTitles programActivityStatusPreferences shellIconTheme
showsActivePaneBorder showsPaneHeaders showsProgramActivityDockBadge
showsProgramActivityNotifications showsProgramStatusInTabs sidebarCollapsed
sidebarPosition sidebarShowsActivity sidebarSwipe tabBarEdge tabIconColorMode
tabIconCount tabIconTintMode tabStyle terminalCellHeightPercent terminalFontName
terminalFontPointSize terminalFontSmoothing terminalFontStyle terminalImproveTextContrast
terminalOptionKeyBehavior terminalPaddingX terminalPaddingY terminalSmoothScrolling
terminalUsesDisplayP3 terminalUseThemePalette toolbarBehavior usesAdvancedCustomization
usesInactiveWindowStyles usesPaneGlass usesStandardInactiveWindowPaneStyles
windowBlurPercent windowTransparencyPercent
""".split()}
JSON_DATA = {"Workspace.customThemes", "Workspace.programActivityStatusPreferences"}


def select(values):
    return {key: json.loads(value) if key in JSON_DATA else value
            for key, value in values.items() if key in KEYS}


def merge(current, saved):
    if not isinstance(saved, dict) or not saved or saved.keys() - KEYS:
        raise ValueError("Expected a nonempty snapshot containing only portable Rex keys")
    return current | {key: json.dumps(value, ensure_ascii=False).encode()
                      if key in JSON_DATA else value for key, value in saved.items()}


def read_live():
    # defaults export returns an empty plist if the domain has not been created.
    result = subprocess.run(["/usr/bin/defaults", "export", DOMAIN, "-"],
                            stdout=subprocess.PIPE, check=True)
    return plistlib.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("capture", "restore"),
                        help="capture live settings, or preview restoring the saved settings")
    parser.add_argument("--apply", action="store_true", help="write the capture or apply the restore")
    parser.add_argument("--if-present", action="store_true",
                        help="skip capture if Rex has no saved preferences")
    args = parser.parse_args()
    if args.if_present and args.operation != "capture":
        parser.error("--if-present is only supported for capture")
    if sys.platform != "darwin":
        parser.error("Rex client preferences are only supported on macOS")
    if args.operation == "restore" and args.apply:
        running = subprocess.run(["/usr/bin/pgrep", "-x", "Rex"],
                                 stdout=subprocess.DEVNULL, check=False)
        if running.returncode != 1:
            parser.error("Quit the Rex app and run restore from another terminal")
    current = read_live()
    if args.if_present and not current:
        return
    live = select(current)
    saved = json.loads(SNAPSHOT.read_text()) if SNAPSHOT.exists() else {}
    if args.operation == "capture":
        if not live:
            parser.error("No Rex settings found; the snapshot was not changed")
        changed = sorted(key for key in live.keys() | saved.keys()
                         if key not in live or key not in saved or live[key] != saved[key])
        if changed and args.apply:
            with tempfile.TemporaryDirectory(dir=SNAPSHOT.parent) as temp:
                draft = Path(temp, SNAPSHOT.name)
                draft.write_text(json.dumps(live, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
                draft.replace(SNAPSHOT)
    else:
        updated = merge(current, saved)
        changed = sorted(key for key, value in saved.items() if key not in live or live[key] != value)
        if changed and args.apply:
            with tempfile.TemporaryDirectory(prefix="rex-preferences-") as temp:
                plist = Path(temp, "merged.plist")
                plist.write_bytes(plistlib.dumps(updated))
                subprocess.run(["/usr/bin/defaults", "import", DOMAIN, str(plist)], check=True)
    if changed:
        print(f"{args.operation.capitalize()} {'applied' if args.apply else 'preview'}:")
        print(*changed, sep="\n")
    else:
        print("Rex preferences already match the snapshot.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, plistlib.InvalidFileException) as error:
        sys.exit(f"Rex preferences: {error}")
