"""Install the tracked Pane theme without backing up notes or window state."""

import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path

THEME = Path(__file__).resolve().parents[3] / '.config/pane/Catppuccin.css'


def configure(home: Path, apply: bool) -> None:
    root = home / 'Library/Application Support/Pane'
    settings = root / 'settings.json'
    target = root / 'Themes' / THEME.name
    print(f"Pane: {'selecting' if apply else 'would select'} {THEME.name} and System appearance")
    if not apply:
        return
    live = subprocess.run(  # noqa: S603 -- system binary and numeric UID
        ['/usr/bin/pgrep', '-u', str(os.getuid()), '-x', 'Pane'],
        check=False,
        stdout=subprocess.DEVNULL,
    )
    if live.returncode != 1:
        raise RuntimeError('Quit Pane before applying settings.' if live.returncode == 0 else 'Could not check if Pane is running.')
    data = json.loads(settings.read_text()) if settings.exists() else {}
    if not isinstance(data, dict):
        raise TypeError('Pane settings must be a JSON object.')
    if target.is_symlink():
        if target.resolve() != THEME:
            raise ValueError(f'Pane theme already points elsewhere: {target}')
    elif target.exists():
        raise ValueError(f'Move the existing theme out of the way first: {target}')
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.symlink_to(THEME)
    data.update(appearance='system', markdownTheme=THEME.name)
    with tempfile.NamedTemporaryFile('w', dir=root, delete=False) as temporary:
        pending = Path(temporary.name)
        try:
            json.dump(data, temporary, indent=2, sort_keys=True)
            temporary.write('\n')
            temporary.close()
            pending.replace(settings)
        finally:
            pending.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='Link and select the theme (quit Pane first).')
    args = parser.parse_args()
    try:
        configure(Path.home(), args.apply)
    except (OSError, RuntimeError, TypeError, ValueError) as error:
        parser.exit(1, f'Pane: {error}\n')


if __name__ == '__main__':
    main()
