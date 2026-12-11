"""Select deliberately portable preferences; never replay whole domains."""

import plistlib
import re
import sys
from pathlib import Path
from urllib.parse import quote

KEYS = {
    "NSGlobalDomain": "AppleLanguages AppleLocale AppleInterfaceStyle AppleIconAppearanceTheme AppleMiniaturizeOnDoubleClick AppleReduceDesktopTinting AppleScrollerPagingBehavior NSGlassTintAmount _HIHideMenuBar NSUserDictionaryReplacementItems",
    "com.apple.dock": "persistent-apps persistent-others showAppExposeGestureEnabled showMissionControlGestureEnabled springboard-columns springboard-rows wvous-br-corner wvous-br-modifier",
    "com.apple.finder": "ShowExternalHardDrivesOnDesktop ShowHardDrivesOnDesktop ShowMountedServersOnDesktop ShowRemovableMediaOnDesktop ShowSidebar SidebarWidth SidebarWidth2 _FXSortFoldersFirst _FXSortFoldersFirstOnDesktop FavoriteTagNames StandardViewSettings DesktopViewSettings NewWindowTarget NewWindowTargetPath",
    "com.apple.screencapture": "location type disable-shadow show-thumbnail showsClicks showsCursor",
    "com.apple.HIToolbox": "AppleEnabledInputSources AppleSelectedInputSources AppleCurrentKeyboardLayoutInputSourceID AppleFnUsageType",
    "com.apple.controlcenter": "AutoHideMenuBarOption",
}
# Explicit display, accessibility and input preferences, not histories or
# hardware-specific window coordinates.
KEYS.update({
    "com.apple.menuextra.clock": "ShowAMPM ShowDayOfWeek TimeAnnouncementsEnabled TimeAnnouncementsIntervalIdentifier",
    "com.apple.universalaccess": "closeViewHotkeysEnabled closeViewZoomFactor FontSizeCategory grayscale hoverColorEnabled hoverTextEnabled hoverTypingEnabled liveSpeechEnabled slowKey slowKeyDelay stickyKey useStickyKeysShortcutKeys",
    "com.apple.ActivityMonitor": "OpenMainWindow SelectedTab ShowCategory",
    "com.apple.loginwindow": "ClockFontIdentifier ClockFontWeight TALLogoutSavesState",
})
for trackpad in ("com.apple.AppleMultitouchTrackpad", "com.apple.driver.AppleBluetoothMultitouch.trackpad"):
    KEYS[trackpad] = "ActuateDetents Dragging DragLock ForceSuppressed TrackpadCornerSecondaryClick TrackpadFiveFingerPinchGesture TrackpadFourFingerHorizSwipeGesture TrackpadFourFingerPinchGesture TrackpadFourFingerVertSwipeGesture TrackpadHorizScroll TrackpadMomentumScroll TrackpadPinch TrackpadRightClick TrackpadScroll TrackpadThreeFingerTapGesture TrackpadTwoFingerDoubleTapGesture TrackpadTwoFingerFromRightEdgeSwipeGesture USBMouseStopsTrackpad"

module_key = re.compile(r'^defaults_set (\S+) (\S+) ')
for module in sorted(Path(__file__).resolve().parents[1].joinpath("modules").glob("[0-9]*.sh")):
    for line in module.read_text().splitlines():
        if match := module_key.match(line):
            domain, key = match.groups()
            KEYS[domain] = f"{KEYS.get(domain, '')} {key}"


def plist(path):
    return plistlib.loads(Path(path).read_bytes())


def rebase(value, old, home):
    if isinstance(value, str):
        for source, dest in ((old, home), ("file://" + quote(old), "file://" + quote(home))):
            if value == source or value.startswith(source + "/"):
                return dest + value[len(source):]
    if isinstance(value, list):
        return [rebase(item, old, home) for item in value]
    if isinstance(value, dict):
        return {key: rebase(item, old, home) for key, item in value.items()}
    return value


if __name__ == "__main__":
    op, *args = sys.argv[1:]
    if op in ("capture", "merge"):
        domain, snapshot, home, *rest = args
        values = plist(snapshot) if snapshot != "-" else plistlib.loads(sys.stdin.buffer.read())
        data = {key: values[key] for key in KEYS.get(domain, "").split() if key in values}
        if domain == "com.apple.controlcenter":
            data.update({k: v for k, v in values.items() if k.startswith(("NSStatusItem Visible ", "NSStatusItem VisibleCC "))})
        if op == "capture":
            result = rebase(data, home, "/__DOTFILES_HOME__")
        elif not data:
            sys.exit(3)  # No settings to merge.
        else:
            result = plist(rest[0]) if rest[0] != "-" else {}
            result.update(rebase(data, "/__DOTFILES_HOME__", home))
        plistlib.dump(result, sys.stdout.buffer)
    elif op == "capture-favorites":
        home, major, file = args
        path = Path(file)
        raw = path.read_bytes()
        plistlib.loads(raw)  # Validate the archive before replacing our previous copy.
        plistlib.dump({"home": home, "major": major, "name": path.name, "data": raw}, sys.stdout.buffer)
    elif op == "extract-favorites":
        source, home, major, output = args
        data = plist(source)
        name = data["name"]
        if data["home"] != home or data["major"] != major:
            sys.exit(3)  # Apple bookmarks are opaque and can depend on home and OS version.
        if not re.fullmatch(r"com\.apple\.LSSharedFileList\.FavoriteItems\.sfl[234]", name):
            raise ValueError("Unexpected Finder favorites filename")
        plistlib.loads(data["data"])
        Path(output, name).write_bytes(data["data"])
        print(name)
