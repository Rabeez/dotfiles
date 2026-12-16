#!/usr/bin/env sh
# Reapply only the CLI setting; the vault registry and other preferences stay local.
set -eu

fail() { printf 'Obsidian CLI: %s\n' "$1" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || fail 'Python 3 is required (standard library only).'
command -v brew >/dev/null 2>&1 || fail 'Homebrew is required by the restore flow.'
case ${1-} in
'') ;;
*) fail 'Run this hook without arguments, after installing the Obsidian cask.' ;;
esac
prefix=$(brew --prefix)
bundle=/Applications/Obsidian.app/Contents/MacOS/obsidian-cli
[ -x "$bundle" ] || fail 'Install a current Obsidian cask in /Applications first.'

python3 - "$bundle" "$prefix/bin/obsidian" <<'PY'
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile

bundle, link = map(Path, sys.argv[1:])
config = Path.home() / 'Library/Application Support/obsidian/obsidian.json'

try:
    if config.is_symlink():
        raise ValueError(f'Refusing to replace symlinked settings: {config}')
    original = config.read_bytes() if config.exists() else None
    settings = json.loads(original) if original is not None else {}
    if not isinstance(settings, dict):
        raise ValueError(f'Expected a JSON object in {config}; left it untouched.')
    need_setting = settings.get('cli') is not True
    need_link = not (link.is_symlink() and link.resolve() == bundle.resolve())
    if need_link and os.path.lexists(link):
        raise ValueError(f'Conflicting command at {link}; left it untouched.')
    if need_setting:
        running = subprocess.run(['pgrep', '-x', 'Obsidian'], stdout=subprocess.DEVNULL)
        if running.returncode != 1:
            raise ValueError('Quit Obsidian and rerun restore before changing its app settings.')
    if need_link:
        link.symlink_to(bundle)
    if need_setting:
        config.parent.mkdir(parents=True, exist_ok=True)
        settings['cli'] = True
        fd, name = tempfile.mkstemp(dir=config.parent, prefix='.obsidian-cli-')
        tmp = Path(name)
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as file:
                json.dump(settings, file, ensure_ascii=False, indent=2)
                file.write('\n')
            if original is not None:
                tmp.chmod(stat.S_IMODE(config.stat().st_mode))
            if config.is_symlink() or (config.read_bytes() if config.exists() else None) != original:
                raise ValueError('Settings changed during restore; reread them and retry.')
            tmp.replace(config)
        finally:
            tmp.unlink(missing_ok=True)
    if need_setting or need_link:
        print('Obsidian CLI enabled. Open Obsidian and run: obsidian help')
except (OSError, ValueError) as error:
    sys.exit(f'Obsidian CLI: {error}')
PY
