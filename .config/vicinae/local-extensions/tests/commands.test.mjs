import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formats } from '../colors/src/formats.ts';
import { nextLevel } from '../keyboard/src/level.ts';
import { adjacentDisplay, monitorDirection } from '../omniwm/src/displays.ts';

test('color formats preserve alpha and reject non-colors', () => {
  assert.deepEqual(formats('some clipboard text'), []);
  assert.equal(formats('#89b4fa')[0].value, '#89b4fa');
  assert.equal(formats('red')[1].value, 'rgb(255 0 0)');
  assert.equal(formats('#00000080')[2].value, 'hsl(0 0% 0% / 0.502)');
  assert.match(formats('oklch(50% 0.1 30)')[3].value, /^oklch\(50% 0\.1 30\)$/);
});

test('brightness clamps at both ends and restores the previous level', () => {
  assert.equal(nextLevel('increase', 0.95), 1);
  assert.equal(nextLevel('decrease', 0.05), 0);
  assert.equal(nextLevel('toggle', 0.23), 0);
  assert.equal(nextLevel('toggle', 0, 0.23), 0.23);
  assert.equal(nextLevel('toggle', 0, 0), 1);
});

test('next/previous display uses window display, cycles, and falls back to current', () => {
  const display = (id, x, y, isCurrent = false) => ({ id, name: id, isCurrent, frame: { x, y } });
  const displays = [display('c', 1280, 0), display('b', 0, 800, true), display('a', 0, 0)];
  assert.equal(adjacentDisplay(displays, 'c', 'next').id, 'a');
  assert.equal(adjacentDisplay(displays, 'a', 'previous').id, 'c');
  assert.equal(adjacentDisplay(displays, undefined, 'next').id, 'c');
});

test('workspace routing respects OmniWM directions and rejects non-neighbor wraps', () => {
  const display = (id, x, y) => ({ id, name: id, isCurrent: id === 'left', frame: { x, y, width: 1000, height: 800 } });
  const displays = [display('left', 0, 0), display('center', 1000, 0), display('right', 2000, 0), display('top', 0, 800)];
  assert.equal(monitorDirection(displays, 'left', 'center'), 'right');
  assert.equal(monitorDirection(displays, 'left', 'top'), 'up');
  assert.equal(monitorDirection(displays, 'center', 'left'), 'left');
  assert.equal(monitorDirection(displays, 'right', 'left'), undefined);
});
