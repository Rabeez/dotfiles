"""Update only the theme-managed literals in OmniWM's editable Luau files."""

import argparse
import re
import stat
import tempfile
from pathlib import Path


# Backgrounds are the most common opaque sRGB pixels in darker_unicat.png
# and unicat_lavender.png, respectively. Other colors follow Catppuccin roles.
PALETTES = {
    "dark": ("#15121C", "#CBA6F7"),
    "light": ("#B4BEFE", "#8839EF"),
}


def replace_once(source, pattern, replacement, label):
    result, count = re.subn(pattern, replacement, source, flags=re.MULTILINE)
    if count != 1:
        raise ValueError(f"Expected exactly one OmniWM {label} field, found {count}")
    return result


def color(source, indent, key, value, alpha):
    pad = " " * indent
    red, green, blue = (int(value[index : index + 2], 16) / 255 for index in (1, 3, 5))
    pattern = rf"^{pad}{key} = \{{\n(?:{pad}    (?:alpha|blue|green|red) = [\d.]+,\n){{4}}{pad}\}},$"
    replacement = (
        f"{pad}{key} = {{\n"
        f"{pad}    alpha = {alpha},\n"
        f"{pad}    blue = {blue:.10g},\n"
        f"{pad}    green = {green:.10g},\n"
        f"{pad}    red = {red:.10g},\n"
        f"{pad}}},"
    )
    return replace_once(source, pattern, replacement, key)


def write_atomic(path, content):
    # Resolve first so a Stow-managed file stays a symlink in the live config.
    path = path.resolve(strict=True)
    if path.read_text() == content:
        return
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as temp:
        temporary_path = Path(temp.name)
        try:
            temp.write(content)
            temp.close()
            temporary_path.chmod(stat.S_IMODE(path.stat().st_mode))
            temporary_path.replace(path)
        finally:
            temporary_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=PALETTES)
    parser.add_argument("config", type=Path)
    parser.add_argument("--wallpaper-background", default="")
    args = parser.parse_args()
    background, mauve = PALETTES[args.mode]
    if args.wallpaper_background:
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", args.wallpaper_background):
            parser.error("wallpaper background must be #RRGGBB")
        background = args.wallpaper_background.upper()

    settings_path = args.config / "settings.luau"
    theme_path = args.config / "shell" / "themes" / "catppuccin-wallpaper.luau"
    try:
        settings = settings_path.read_text()
        theme = theme_path.read_text()
        settings = color(settings, 8, "color", mauve, 0.5)
        settings = color(settings, 8, "backdrop", background, 1)
        settings = color(settings, 12, "hovered", mauve, 1)
        theme = replace_once(
            theme,
            rf'^(    {args.mode} = \{{\n        background = )"#[\da-fA-F]{{6}}",$',
            rf'\g<1>"{background}",',
            f"{args.mode} palette background",
        )
        write_atomic(settings_path, settings)
        write_atomic(theme_path, theme)
    except (OSError, ValueError) as error:
        parser.exit(1, f"OmniWM theme: {error}\n")


if __name__ == "__main__":
    main()
