import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { toggleTheme } from '../user-actions/src/theme-toggle.ts';

test('User actions exposes Lock Screen as an immediate macOS command', () => {
  const manifest = JSON.parse(readFileSync(new URL('../user-actions/package.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.platforms, ['macOS']);
  const command = manifest.commands.find(({ name }) => name === 'lock-screen');
  assert.equal(command?.title, 'Lock Screen');
  assert.equal(command?.mode, 'no-view');
});

const home = '/Users/Fixture';
const unavailable = Object.assign(new Error('not running'), { code: 1 });

test('Global Theme Toggle runs the registered Rex action when Rex is open', async () => {
  const calls = [];
  await toggleTheme(async (file, args) => { calls.push([file, args]); }, home, 501);
  assert.deepEqual(calls[0], ['/usr/bin/pgrep', ['-u', '501', '-x', 'Rex']]);
  assert.match(calls[1][0], /^\/Users\/Fixture\/Library\/.*\/rex$/);
  assert.deepEqual(calls[1][1], ['--autostart=false', '--timeout=60s', 'do', 'global_theme_toggle']);
  assert.equal(calls.length, 2);
});

test('without Rex the toggle uses the command behind tmux prefix + T', async () => {
  const calls = [];
  await toggleTheme(async (file, args) => {
    calls.push([file, args]);
    if (calls.length === 1) throw unavailable;
  }, home, 501);
  assert.deepEqual(calls.slice(1), [[`${home}/dotfiles/scripts/global_theme_switcher/set-theme.sh`, ['toggle']]]);
});

test('a probe or Rex action failure never triggers a second toggle', async () => {
  for (const failAt of [1, 2]) {
    let calls = 0;
    await assert.rejects(toggleTheme(async () => {
      if (++calls === failAt) throw new Error('failure');
    }, home, 501), /failure/);
    assert.equal(calls, failAt);
  }
});
