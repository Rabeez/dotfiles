import { closeMainWindow, environment, showHUD } from '@vicinae/api';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { adjacentDisplay, monitorDirection, type Display } from './displays';

const run = promisify(execFile);
const cli = '/Applications/OmniWM.app/Contents/MacOS/omniwmctl';
const options = { timeout: 5000, encoding: 'utf8' as const };

type Reply<T> = { ok: boolean; code?: string; message?: string; result?: { payload: T } };
class IPCError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}
async function call<T = void>(...args: string[]): Promise<T> {
  try {
    const { stdout } = await run(cli, [...args, '--json'], options);
    const reply = JSON.parse(stdout) as Reply<T>;
    if (!reply.ok) throw new IPCError(reply.message || 'Command failed', reply.code);
    return reply.result?.payload as T;
  } catch (error) {
    const e = error as Error & { stdout?: string; stderr?: string };
    if (e instanceof IPCError) throw e;
    let reply: Reply<T> | undefined;
    try { reply = JSON.parse(e.stdout ?? '') as Reply<T>; } catch { /* not JSON */ }
    throw new IPCError(reply?.message || reply?.code || e.stderr?.trim() || e.message, reply?.code);
  }
}

async function action(runAction: () => Promise<void>) {
  try {
    await closeMainWindow();
    await runAction();
  } catch (error) {
    const e = error as Error & { stderr?: string };
    await showHUD(e.stderr?.trim() || e.message);
  }
}

async function connectedDisplays() {
  const { displays } = await call<{ displays: Display[] }>('query', 'displays', '--fields', 'id,name,is-current,frame,active-workspace');
  if (displays.length < 2) throw new Error('Only one display is connected');
  return displays;
}

type WindowAction = 'next' | 'previous' | 'float' | 'maximize' | 'restore' | 'minimize' | 'peek-desktop';
type FocusedWindow = { id: string; pid: number; windowId: number; display?: { id: string }; mode: 'tiling' | 'floating'; isFullscreen: boolean };

async function focusedWindow() {
  const { windows } = await call<{ windows: FocusedWindow[] }>(
    'query', 'windows', '--focused', '--fields', 'id,pid,window-id,display,mode,is-fullscreen');
  if (!windows[0]) throw new Error('No focused OmniWM window');
  return windows[0];
}

export function windowAction(kind: WindowAction) {
  return action(async () => {
    if (kind === 'peek-desktop') {
      await run(join(environment.assetsPath, 'windows'), [kind], options);
      return;
    }
    const window = await focusedWindow();
    if (kind === 'minimize') {
      await run(join(environment.assetsPath, 'windows'), [kind, String(window.pid), String(window.windowId)], options);
    } else if (kind === 'float') {
      await call('window', 'toggle-floating', window.id);
    } else if (kind === 'maximize' || kind === 'restore') {
      if (window.mode === 'floating') {
        if (kind === 'restore') return;
        await call('window', 'toggle-floating', window.id);
      }
      // This IPC command targets focus, not a window ID. Recheck before toggling.
      const current = await focusedWindow();
      if (current.id !== window.id || current.mode !== 'tiling') throw new Error('The target is no longer the focused OmniWM tile');
      if (current.isFullscreen !== (kind === 'maximize')) await call('command', 'toggle-fullscreen');
    } else {
      const target = adjacentDisplay(await connectedDisplays(), window.display?.id, kind);
      const workspace = target?.activeWorkspace?.rawName;
      if (!target || !workspace) throw new Error('Target display has no active workspace');
      await call('window', 'move-to-workspace', window.id, workspace);
      await showHUD(`Moved window to ${target.name}`);
    }
  });
}

export function workspaceAction(kind: 'next' | 'previous') {
  return action(async () => {
    const { workspace, display } = await call<{ workspace?: { rawName: string }; display?: { id: string } }>(
      'query', 'active-workspace');
    if (!workspace || !display) throw new Error('No active OmniWM workspace');
    const displays = await connectedDisplays();
    const target = adjacentDisplay(displays, display.id, kind);
    const direction = target && monitorDirection(displays, display.id, target.id);
    if (!target) throw new Error('Target display is unavailable');
    // With two displays every native neighbor leads to the same target.
    // Try the other directions only on a confirmed no-neighbor response;
    // never guess an alternate destination on larger arrangements.
    const directions = displays.length === 2
      ? [...new Set([direction, 'left', 'right', 'up', 'down'].filter(Boolean))]
      : direction ? [direction] : [];
    let moved = false;
    for (const candidate of directions) {
      try {
        await call('workspace', 'move-to-monitor', workspace.rawName, candidate!, '--force');
        moved = true;
        break;
      } catch (error) {
        if (!(error instanceof IPCError) || error.code !== 'not_found') throw error;
      }
    }
    if (!moved) throw new Error('The target is not a direct neighbor in OmniWM’s monitor arrangement');
    const { workspaces } = await call<{ workspaces: { display?: { id: string } }[] }>(
      'query', 'workspaces', '--workspace', workspace.rawName, '--fields', 'display');
    if (workspaces[0]?.display?.id !== target.id) throw new Error('OmniWM did not move the workspace to the expected display');
    await showHUD(`Moved workspace to ${target.name}`);
  });
}
