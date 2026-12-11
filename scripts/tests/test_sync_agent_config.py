import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from custom_agent_stuff.sync_config import read_section

ROOT = Path(__file__).resolve().parents[2]
SYNC = 'custom_agent_stuff/sync_config.py'
OC = '.config/opencode/opencode.json'


class SyncAgentConfigTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name in (SYNC, OC, *[f'{folder}/{kind}.json'
                    for folder in ('custom_agent_stuff/config', '.pi/agent')
                    for kind in ('mcp', 'lsp')]):
            dest = self.root / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, dest)

    def run_sync(self, *args):
        return subprocess.run([sys.executable, str(self.root / SYNC), *args], capture_output=True, text=True, check=False)

    def update_manifest(self, kind, key, update):
        path = self.root / f'custom_agent_stuff/config/{kind}.json'
        data = json.loads(path.read_text())
        update(data[key])
        path.write_text(json.dumps(data))

    def verify_sync(self, kind):
        pi_path = self.root / f'.pi/agent/{kind}.json'
        oc_path = self.root / OC
        pi_before, oc_before = pi_path.read_text(), oc_path.read_text()
        _, start, end = read_section(oc_before, kind)
        drift = self.run_sync(kind, '--check')
        self.assertEqual(drift.returncode, 1, drift.stderr)
        self.assertEqual(drift.stdout.count('Drift in'), 2)
        self.assertEqual((pi_path.read_text(), oc_path.read_text()), (pi_before, oc_before))
        applied = self.run_sync(kind)
        self.assertEqual(applied.returncode, 0, applied.stderr)
        actual = oc_path.read_text()
        section, actual_start, actual_end = read_section(actual, kind)
        self.assertEqual((actual[:actual_start], actual[actual_end:]), (oc_before[:start], oc_before[end:]))
        check = self.run_sync(kind, '--check')
        self.assertEqual(check.returncode, 0, check.stderr)
        return json.loads(pi_path.read_text()), section

    def test_mcp_launch_change_preserves_local_vault_and_policy(self):
        pi_before = json.loads((self.root / '.pi/agent/mcp.json').read_text())['mcpServers']['obsidian']
        self.update_manifest('mcp', 'obsidian', lambda v: v['argv'].__setitem__(2, 'obsidian-mcp@test'))
        pi, oc = self.verify_sync('mcp')
        p = pi['mcpServers']['obsidian']
        self.assertEqual(p['exposure'], pi_before['exposure'])
        self.assertEqual(p['args'][-2:], pi_before['args'][-2:])
        self.assertEqual(p['args'][1], 'obsidian-mcp@test')
        self.assertEqual(oc['servers']['obsidian']['command'], [p['command'], *p['args']])

    def test_lsp_launch_change_preserves_roots_extensions_and_override(self):
        pi_before = json.loads((self.root / '.pi/agent/lsp.json').read_text())['servers'][0]
        self.update_manifest('lsp', 'pyrefly', lambda v: v.__setitem__(0, '~/bin/pyrefly-test'))
        pi, oc = self.verify_sync('lsp')
        p = next(server for server in pi['servers'] if server['id'] == 'pyrefly')
        self.assertEqual(p, {**pi_before, 'bin': '~/bin/pyrefly-test'})
        self.assertEqual(oc['pyrefly']['command'], ['{env:HOME}/bin/pyrefly-test', *p['args']])
        self.assertEqual(oc['pyright'], {'disabled': True})
        self.assertEqual(oc['pyrefly']['extensions'], ['.py', '.pyi'])


if __name__ == '__main__':
    unittest.main()
