"""Portable Helium settings and Chromium's native custom-color theme on macOS."""

import argparse
import copy
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from io import BytesIO
from pathlib import Path
from xml.parsers.expat import ExpatError

DOMAIN = "net.imput.helium"
SNAPSHOT = Path(__file__).resolve().with_name("backups") / f"{DOMAIN}.plist"
CLOSED_REQUIRED = 3

# Match Chrome Canary's custom seed. Chromium uses a signed opaque SkColor
# and generates both palettes from the same color.
THEME_SEED = 0xE5D5FC - 0x1000000
EXTENSION_ID = re.compile(r"[a-p]{32}")
AUTO_CATPPUCCIN = (
    "maliigfbfppgdnpehanjabbgpokcejlh",  # Auto Switch first, with Auto / Mocha selected.
    "bkkmolkhemgaeaeggcmfbghljjjoofoh",  # Wait for Mocha to be Ready before installing Latte.
    "jhjnalhegpceacdhbplhnakmkdliaddd",
)
THEME_RECIPE = "catppuccin-auto-mocha-latte"
# Native settings-only exports. Never read raw extension storage from the profile.
EXPORTS = {
    "stylus": "stylus.json",
    "dark-reader": "dark-reader.json",
    "vimium": "vimium.json",
    "tampermonkey": "tampermonkey.zip",
    "ublock": "ublock.txt",
}
MAX_EXPORT_BYTES = 32 * 1024 * 1024

# Allowlist user settings, never whole Chromium trees or the raw Cocoa domain.
# Paths are tuples because some literal Chromium keys include dots.
def pref_types(kind, paths):
    return {tuple(path.split(".")): kind for path in paths.split()}


PROFILE_PREFS = {
    **pref_types(bool, """
        bookmark_bar.show_on_all_tabs browser.show_forward_button
        credentials_enable_service download.prompt_for_download
        profile.password_manager_enabled enable_do_not_track
        autofill.profile_enabled autofill.credit_card_enabled
        helium.completed_onboarding helium.omnibox.autocomplete.bookmark_enabled
        helium.omnibox.autocomplete.history_enabled
        helium.browser.centered_location_bar helium.browser.minimal_location_bar
        helium.browser.mru_tab_cycling helium.browser.new_tab_next_to_active
        helium.browser.native_frame_materials helium.browser.persistent_pins
        helium.browser.rounded_frame helium.browser.shift_right_click_context_menu
        helium.browser.show_avatar_button helium.browser.show_back_button
        helium.browser.show_dynamic_new_tab_button helium.browser.show_extensions_button
        helium.browser.show_media_button helium.browser.show_menu_button
        helium.browser.show_progress_bar helium.browser.show_reload_button
        helium.browser.show_vertical_tabs_collapse_button helium.browser.show_zoom_indicator
        helium.browser.vertical_right_aligned helium.browser.zen_mode
        helium.browser.zen_mode_sidebar_pinned helium.browser.zen_mode_top_chrome_pinned
        helium.services.bangs helium.services.browser_updates helium.services.disable_schema_alerts
        helium.services.enabled helium.services.ext_proxy helium.services.spellcheck_files
        helium.services.ublock_assets helium.services.user_consented helium.services.web_push
        vertical_tabs.collapsed_state vertical_tabs.expand_on_hover spellcheck.use_spelling_service
    """),
    **pref_types(int, """
        bookmark_bar.visibility_state helium.browser.layout helium.browser.ui_density
        helium.services.schema_version vertical_tabs.uncollapsed_width
        webkit.webprefs.default_font_size webkit.webprefs.default_fixed_font_size
        webkit.webprefs.minimum_font_size webkit.webprefs.minimum_logical_font_size
    """),
    **pref_types(str, "intl.accept_languages intl.selected_languages"),
    **pref_types(list, "spellcheck.dictionaries extensions.pinned_extensions"),
    **pref_types(dict, "helium.browser.custom_accelerators extensions.commands"),
    **{("webkit", "webprefs", "fonts", name): dict for name in (
        "standard", "fixed", "serif", "sansserif", "cursive", "fantasy", "math",
    )},
    ("devtools", "preferences", "currentDockState"): str,
}
LOCAL_PREFS = {
    **pref_types(bool, "browser.hovercard.memory_usage_enabled browser.hovercard.image_previews_enabled "
                       "hardware_acceleration_mode.enabled helium.widevine_consent"),
    **pref_types(list, "browser.enabled_labs_experiments"),
}
MAC_PREFS = {"SUEnableAutomaticChecks": bool, "SUAutomaticallyUpdate": bool, "NSUserKeyEquivalents": dict}


def profile_root():
    return Path.home() / "Library/Application Support" / DOMAIN


def read_json(path, *, required=False):
    try:
        with path.open(encoding="utf-8") as source:
            data = json.load(source)
    except FileNotFoundError:
        if required:
            raise
        return {}
    if not isinstance(data, dict):
        raise TypeError(f"Expected an object in {path.name}")
    return data


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as tmp:
        staged = Path(tmp.name)
        try:
            tmp.write(data)
            tmp.close()
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def json_bytes(data):
    return json.dumps(data, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode()


def write_json(path, data):
    atomic_write(path, json_bytes(data))


def running():
    result = subprocess.run(["/usr/bin/pgrep", "-u", str(os.getuid()), "-x", "Helium"],  # noqa: S603
                            stdout=subprocess.DEVNULL, check=False)
    if result.returncode not in (0, 1):
        raise RuntimeError("Could not check whether Helium is running")
    return result.returncode == 0


def theme_preferences(prefs):
    theme = prefs.setdefault("browser", {}).setdefault("theme", {})
    theme.update({
        "color_scheme2": 0,  # Chromium kSystem: follow macOS light/dark, not its accent.
        "color_variant2": 1,  # Chromium kTonalSpot, as used by the custom picker.
        "follows_system_colors": False,
        "is_grayscale2": False,
        "user_color2": THEME_SEED,
    })
    extension_theme = prefs.setdefault("extensions", {}).setdefault("theme", {})
    extension_theme.pop("pack", None)
    extension_theme["id"] = "user_color_theme_id"
    prefs.get("autogenerated", {}).get("theme", {}).pop("color", None)


def apply_theme(apply):
    path = profile_root() / "Default/Preferences"
    if not path.is_file():
        raise FileNotFoundError("No Default profile; launch Helium once or run bootstrap")
    if not apply:
        print("Helium: configure the Canary custom color and follow macOS appearance (preview)")
        return 0
    if running():
        return CLOSED_REQUIRED
    old = read_json(path, required=True)
    new = copy.deepcopy(old)
    theme_preferences(new)
    if new == old:
        return 0
    if running():
        return CLOSED_REQUIRED
    write_json(path, new)
    return 0


def select_prefs(data, fields):
    selected = {}
    for path, kind in fields.items():
        node = data
        for key in path:
            if not isinstance(node, dict) or key not in node:
                break
            node = node[key]
        else:
            if type(node) is not kind:
                raise TypeError(f"Unexpected type for {'.'.join(path)}")
            target = selected
            for key in path[:-1]:
                target = target.setdefault(key, {})
            target[path[-1]] = node
    return selected


def merge(live, saved):
    for key, value in saved.items():
        if isinstance(value, dict) and isinstance(live.get(key), dict):
            merge(live[key], value)
        else:
            live[key] = value


def read_plist(raw):
    data = plistlib.loads(raw)
    if not isinstance(data, dict):
        raise TypeError("Expected a plist dictionary")
    return data


def mac_preferences():
    path = Path.home() / "Library/Preferences" / f"{DOMAIN}.plist"
    if not path.exists():
        return {}
    # Use the preferences daemon rather than raw on-disk bytes when the domain exists.
    result = subprocess.run(["/usr/bin/defaults", "export", DOMAIN, "-"],  # noqa: S603
                            capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"Could not export the macOS preferences domain {DOMAIN}")
    return read_plist(result.stdout)


def restore_mac(saved):
    if not saved:
        return
    live = mac_preferences()
    original = copy.deepcopy(live)
    merge(live, saved)
    if live != original:
        with tempfile.TemporaryDirectory(prefix="helium-defaults-") as work:
            path = Path(work) / f"{DOMAIN}.plist"
            path.write_bytes(plistlib.dumps(live))
            subprocess.run(["/usr/bin/defaults", "import", DOMAIN, str(path)], check=True)  # noqa: S603


def web_store_ids(secure, *, themes=False):
    result = []
    for extension_id, entry in secure.get("extensions", {}).get("settings", {}).items():
        manifest = entry.get("manifest", {})
        if (EXTENSION_ID.fullmatch(extension_id) and entry.get("location") == 1
                and entry.get("from_webstore") is True and ("theme" in manifest) == themes):
            result.append(extension_id)
    return sorted(result)


def export_path(name):
    return SNAPSHOT.parent / "helium-exports" / EXPORTS[name]


def validate_export(name, path):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected a regular {name} export: {path}")
    with path.open("rb") as source:
        data = source.read(MAX_EXPORT_BYTES + 1)
    if not data or len(data) > MAX_EXPORT_BYTES:
        raise ValueError(f"Empty or oversized {name} export: {path}")
    if name == "tampermonkey":
        with zipfile.ZipFile(BytesIO(data)) as archive:
            if not archive.namelist() or sum(item.file_size for item in archive.infolist()) > MAX_EXPORT_BYTES:
                raise ValueError("Empty or oversized Tampermonkey ZIP")
            if archive.testzip() is not None:
                raise ValueError("Corrupt Tampermonkey ZIP")
        return data  # Keep the native archive intact; never extract it here.
    payload = json.loads(data)
    valid = {
        "stylus": isinstance(payload, list) and bool(payload) and all(isinstance(item, dict) for item in payload),
        "dark-reader": isinstance(payload, dict) and isinstance(payload.get("theme"), dict),
        "vimium": isinstance(payload, dict) and (not payload or bool(payload.keys() & {
            "settingsVersion", "keyMappings", "exclusionRules", "searchEngines", "newTabDestination",
            "newTabUrl", "scrollStepSize", "linkHintCharacters", "linkHintNumbers", "filterLinkHints",
            "smoothScroll", "waitForEnterForFilteredHints", "grabBackFocus", "hideHud", "hideUpdateNotifications",
            "regexFindMode", "ignoreKeyboardLayout", "previousPatterns", "nextPatterns", "userDefinedLinkHintCss",
            "autoOpenVomnibarOnNewTab", "useLinkNameForFilteredHints",
        })),  # Native exports from some Vimium versions omit settingsVersion.
        "ublock": isinstance(payload, dict) and isinstance(payload.get("userSettings"), dict)
        and isinstance(payload.get("userFilters"), str),
    }
    if not valid[name]:
        raise ValueError(f"Not a recognizable {name} settings export: {path}")
    return data


def show_exports():
    for name in EXPORTS:
        path = export_path(name)
        if path.exists() or path.is_symlink():
            validate_export(name, path)
            print(f"Helium: {name} export available for manual import: {path}")
        else:
            print(f"Helium: no {name} export saved (optional)")


def save_export(name, source, apply):
    data = validate_export(name, source)
    target = export_path(name)
    if apply:
        atomic_write(target, data)
    print(f"Helium: {'saved' if apply else 'would save'} {name} export to {target}")
    return 0


def capture(apply, *, if_present=False):
    show_exports()
    root = profile_root()
    prefs = root / "Default/Preferences"
    if not prefs.is_file():
        if not if_present:
            raise FileNotFoundError("No Default-profile preferences found; keeping the previous snapshot")
        print("Helium: no Default profile; keeping the previous snapshot.")
        return 0
    if not apply:
        print(f"Helium: export portable settings and extension IDs to {SNAPSHOT} (preview)")
        return 0
    secure = read_json(root / "Default/Secure Preferences", required=True)
    snapshot = {
        "version": 1,
        "macOS": select_prefs(mac_preferences(), {(key,): kind for key, kind in MAC_PREFS.items()}),
        "localState": select_prefs(read_json(root / "Local State", required=True), LOCAL_PREFS),
        "preferences": select_prefs(read_json(prefs, required=True), PROFILE_PREFS),
        "webStoreExtensions": web_store_ids(secure),
    }
    # Record the reinstall recipe, not the active palette, theme packs, or extension storage.
    switcher, *themes = AUTO_CATPPUCCIN
    if switcher in snapshot["webStoreExtensions"] and set(themes) <= set(web_store_ids(secure, themes=True)):
        snapshot["themeSetup"] = THEME_RECIPE
    validate_snapshot(snapshot)
    data = plistlib.dumps(snapshot)
    if not SNAPSHOT.exists() or SNAPSHOT.read_bytes() != data:
        atomic_write(SNAPSHOT, data)
    print(f"Helium: saved {SNAPSHOT} ({len(snapshot['webStoreExtensions'])} Web Store extensions)")
    return 0


def load_snapshot():
    snapshot = read_plist(SNAPSHOT.read_bytes())
    validate_snapshot(snapshot)
    return snapshot


def validate_snapshot(snapshot):
    if type(snapshot.get("version")) is not int or snapshot["version"] != 1:
        raise ValueError("Unsupported Helium snapshot version")
    for key, fields in (("macOS", {(key,): kind for key, kind in MAC_PREFS.items()}),
                        ("localState", LOCAL_PREFS), ("preferences", PROFILE_PREFS)):
        if not isinstance(snapshot.get(key), dict) or select_prefs(snapshot[key], fields) != snapshot[key]:
            raise ValueError(f"Unexpected settings in Helium snapshot section: {key}")
    ids = snapshot.get("webStoreExtensions")
    if not isinstance(ids, list) or not all(isinstance(i, str) and EXTENSION_ID.fullmatch(i) for i in ids):
        raise ValueError("Invalid Helium Web Store extension inventory")
    if "themeSetup" in snapshot and (snapshot["themeSetup"] != THEME_RECIPE or AUTO_CATPPUCCIN[0] not in ids):
        raise ValueError("Invalid Helium theme setup")


def apply_profile_changes(root, changes, mac):
    if not changes:
        restore_mac(mac)
        return None
    root.mkdir(parents=True, exist_ok=True)
    recovery = Path(tempfile.mkdtemp(prefix=".helium-restore-", dir=root))
    attempted = []
    keep_recovery = False
    try:
        # Copy exact prior bytes before any live write, including unrecognized settings.
        for path, prior, replacement in changes:
            name = path.name
            if prior is not None:
                (recovery / f"{name}.before").write_bytes(prior)
            (recovery / f"{name}.after").write_bytes(replacement)
        if running():
            return CLOSED_REQUIRED
        for path, prior, _ in changes:
            attempted.append((path, prior))
            atomic_write(path, (recovery / f"{path.name}.after").read_bytes())
        restore_mac(mac)
    except BaseException:
        failures = []
        for path, prior in reversed(attempted):
            try:
                if prior is None:
                    path.unlink(missing_ok=True)
                else:
                    # If this write failed before replacing the file, leave it alone.
                    try:
                        unchanged = path.read_bytes() == prior
                    except FileNotFoundError:
                        unchanged = False
                    if not unchanged:
                        atomic_write(path, prior)
            except OSError as exc:
                failures.append(exc)
        if failures:
            keep_recovery = True
            raise RuntimeError(f"Profile rollback incomplete; exact original files are in {recovery}") from failures[0]
        raise
    finally:
        if not keep_recovery:
            shutil.rmtree(recovery)
    return None


def bootstrap(apply):
    snapshot = load_snapshot()
    show_exports()
    if snapshot.get("themeSetup") == THEME_RECIPE:
        print("Helium: for automatic Catppuccin, set Appearance to System and reinstall Auto Switch (Auto / Mocha), "
              "then Mocha (wait for Ready), then Latte. Run helium.py extensions for links.")
    if not apply:
        print(f"Helium: merge {SNAPSHOT} into the Default profile (preview)")
        print("Use a system-following color unless a theme extension is already active.")
        print("Quit Helium before applying. Reinstall Web Store extensions separately.")
        return 0
    if running():
        return CLOSED_REQUIRED
    root = profile_root()
    changes = []
    for path, settings in ((root / "Local State", snapshot["localState"]),
                           (root / "Default/Preferences", snapshot["preferences"])):
        try:
            prior = path.read_bytes()
        except FileNotFoundError:
            prior = None
        old = {} if prior is None else json.loads(prior)
        if not isinstance(old, dict):
            raise TypeError(f"Expected an object in {path.name}")
        new = copy.deepcopy(old)
        merge(new, settings)
        if path.name == "Preferences":
            theme_id = old.get("extensions", {}).get("theme", {}).get("id", "")
            if not EXTENSION_ID.fullmatch(theme_id):
                theme_preferences(new)
        if new != old:
            changes.append((path, prior, json_bytes(new)))
    if running():
        return CLOSED_REQUIRED
    result = apply_profile_changes(root, changes, snapshot["macOS"])
    if result == CLOSED_REQUIRED:
        return result
    print("Helium: portable settings applied. Reinstall Web Store extensions separately.")
    return 0


def show_extensions():
    snapshot = load_snapshot()
    ids = snapshot["webStoreExtensions"]
    if snapshot.get("themeSetup") == THEME_RECIPE:
        ids = [*AUTO_CATPPUCCIN, *(i for i in ids if i not in AUTO_CATPPUCCIN)]
    for extension_id in ids:
        print(f"https://chromewebstore.google.com/detail/{extension_id}")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    theme = commands.add_parser("theme", help="configure the Default profile to follow macOS appearance")
    save = commands.add_parser("capture", help="export portable settings")
    save.add_argument("--if-present", action="store_true", help="skip if there is no Default profile")
    restore = commands.add_parser("bootstrap", help="merge portable settings before launch")
    commands.add_parser("extensions", help="print Web Store reinstall links")
    native = commands.add_parser("save-export", help="validate and save a native extension export")
    native.add_argument("extension", choices=EXPORTS)
    native.add_argument("file", type=Path)
    for command in (theme, save, restore, native):
        command.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("Helium integration is for macOS only")
    try:
        if args.command == "theme":
            result = apply_theme(args.apply)
        elif args.command == "capture":
            result = capture(args.apply, if_present=args.if_present)
        elif args.command == "bootstrap":
            result = bootstrap(args.apply)
        elif args.command == "save-export":
            result = save_export(args.extension, args.file, args.apply)
        else:
            result = show_extensions()
    except (OSError, TypeError, ValueError, AttributeError, RuntimeError, subprocess.SubprocessError,
            plistlib.InvalidFileException, ExpatError, zipfile.BadZipFile) as exc:
        print(f"Helium: {exc}", file=sys.stderr)
        return 1
    if result == CLOSED_REQUIRED:
        print("Quit Helium completely before applying its settings.", file=sys.stderr)
    return result


if __name__ == "__main__":
    sys.exit(main())
