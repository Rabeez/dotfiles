import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// OpenCode injects its TUI SDK at plugin load; mirror Plugin.define's registration seam.
const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === '@opencode/plugin/tui'
      ? { url: 'data:text/javascript,export const Plugin={define:x=>x}', shortCircuit: true }
      : next(specifier, context);
  },
});
const { default: plugin } = await import('../../.config/opencode/rex-agent/tui.js');
hook.deregister();

test('OpenCode TUI palette and /rex test emit the shared notification', (t) => {
  const originalBlock = process.env.REX_BLOCK;
  const originalToken = process.env.OSC7577_TOKEN;
  t.after(() => {
    if (originalBlock === undefined) delete process.env.REX_BLOCK;
    else process.env.REX_BLOCK = originalBlock;
    if (originalToken === undefined) delete process.env.OSC7577_TOKEN;
    else process.env.OSC7577_TOKEN = originalToken;
  });
  process.env.REX_BLOCK = 'fixture';
  delete process.env.OSC7577_TOKEN;
  let command;
  const toasts = [];
  const api = {
    options: {}, keymap: { layer: (create) => { [command] = create().commands; } },
    ui: { toast: { show: (toast) => toasts.push(toast) } },
  };
  plugin.setup(api);
  assert.equal(command.palette, true);
  assert.equal(command.slash.name, 'rex');
  const writes = [];
  const write = t.mock.method(process.stdout, 'write', (value) => { writes.push(value); return true; });
  try { command.run('test'); } finally { write.mock.restore(); }
  assert.equal(writes.length, 1);
  assert.equal(writes[0], '\x1b]7501;id=opencode-notification-test:state=done:app=opencode:title=T3BlbkNvZGUgbm90aWZpY2F0aW9uIHRlc3Q=\x1b\\');
  assert.match(toasts[0].message, /test sent/);
});
