#!/usr/bin/env python3
"""Sync shared launch fields without owning the surrounding harness settings."""
import argparse
import copy
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OPENCODE = '.config/opencode/opencode.json'


def read_section(text, key):
    # OpenCode's outer document is JSONC; managed top-level sections are JSON.
    matches = list(re.finditer(rf'^  "{key}":\s*(?={{)', text, re.MULTILINE))
    if len(matches) != 1:
        raise ValueError(f'Expected exactly one top-level {key!r} section')
    start = matches[0].end()
    section, size = json.JSONDecoder().raw_decode(text[start:])
    return section, start, start + size


def replace_section(text, start, end, value):
    rendered = json.dumps(value, indent=2, ensure_ascii=False)
    return text[:start] + rendered.replace('\n', '\n  ') + text[end:]


def mcps(pi, oc, manifest):
    pi = copy.deepcopy(pi)
    oc = copy.deepcopy(oc)
    for name, launch in manifest.items():
        if name in oc and name in oc.get('servers', {}):
            raise ValueError(f'Duplicate OpenCode MCP entry: {name}')
        p = pi['mcpServers'][name]
        o = oc[name] if name in oc else oc['servers'][name]
        marker = launch.get('harnessArgsFrom')
        if 'url' in launch:
            p.pop('command', None)
            p.pop('args', None)
            o.pop('command', None)
            p['url'] = o['url'] = launch['url']
            o['type'] = 'remote'
        else:
            for entry, argv in [(p, [p.get('command'), *p.get('args', [])]),
                                (o, o.get('command', []))]:
                tail = []
                if marker:
                    if marker not in argv or argv.count(marker) != 1 or argv[-1] == marker:
                        raise ValueError(f'{name}: missing or ambiguous harness-local {marker} arguments')
                    tail = argv[argv.index(marker):]
                command = [*launch['argv'], *tail]
                entry.pop('url', None)
                if entry is p:
                    p['command'], p['args'] = command[0], command[1:]
                else:
                    o['type'], o['command'] = 'local', command
    return pi, oc


def lsps(pi, oc, manifest):
    pi = copy.deepcopy(pi)
    oc = copy.deepcopy(oc)
    for name, (binary, *args) in manifest.items():
        matches = [server for server in pi['servers'] if server['id'] == name]
        if len(matches) != 1:
            raise ValueError(f'Expected exactly one Pi LSP entry for {name}')
        matches[0].update(bin=binary, args=args)
        oc_binary = '{env:HOME}/' + binary[2:] if binary.startswith('~/') else binary
        oc[name]['command'] = [oc_binary, *args]
    return pi, oc


def plan(root, kind):
    path = root / f'.pi/agent/{kind}.json'
    oc_path = root / OPENCODE
    manifest = json.loads((root / f'custom_agent_stuff/config/{kind}.json').read_text())
    original = path.read_text()
    pi = json.loads(original)
    oc_original = oc_path.read_text()
    oc, start, end = read_section(oc_original, kind)
    new_pi, new_oc = {'mcp': mcps, 'lsp': lsps}[kind](pi, oc, manifest)
    return {
        path: (original, json.dumps(new_pi, indent=2, ensure_ascii=False) + '\n' if new_pi != pi else original),
        oc_path: (oc_original, replace_section(oc_original, start, end, new_oc) if new_oc != oc else oc_original),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kind', choices=['mcp', 'lsp'])
    parser.add_argument('--check', action='store_true', help='Report drift without writing files')
    options = parser.parse_args()
    try:
        changes = plan(ROOT, options.kind)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.exit(2, f'Cannot sync {options.kind}: {exc}\n')
    drift = False
    for path, (original, updated) in changes.items():
        if original == updated:
            continue
        drift = True
        if not options.check:
            path.write_text(updated)
        print(f'{"Drift in" if options.check else "Updated"} {path.relative_to(ROOT)}')
    return int(options.check and drift)


if __name__ == '__main__':
    raise SystemExit(main())
