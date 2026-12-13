import { closeMainWindow, showHUD } from '@vicinae/api';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { adjacentDisplay, type Display } from './displays';

const run = promisify(execFile);
const cli = '/Applications/OmniWM.app/Contents/MacOS/omniwmctl';
async function call<T>(...args: string[]): Promise<T> {
  const options = { timeout: 5000, encoding: 'utf8' as const };
  try {
    const { stdout } = await run(cli, args, options);
    return JSON.parse(stdout).result?.payload as T;
  } catch (error) {
    const e = error as Error & { stdout?: string; stderr?: string };
    let message: string | undefined;
    try { message = JSON.parse(e.stdout ?? '').message; } catch { /* not JSON */ }
    throw new Error(message || e.stderr?.trim() || e.message);
  }
}

export async function windowAction(action: 'next' | 'previous' | 'float') {
  try {
    await closeMainWindow();
    const { windows } = await call<{ windows: { id: string; display?: { id: string } }[] }>(
      'query', 'windows', '--focused', '--fields', 'id,display');
    const window = windows[0];
    if (!window) throw new Error('No focused OmniWM window');
    if (action === 'float') {
      await call('window', 'toggle-floating', window.id);
      return;
    }
    const { displays } = await call<{ displays: Display[] }>('query', 'displays', '--fields', 'id,name,is-current,frame,active-workspace');
    if (displays.length < 2) throw new Error('Only one display is connected');
    const target = adjacentDisplay(displays, window.display?.id, action);
    const workspace = target?.activeWorkspace?.rawName;
    if (!workspace) throw new Error('Target display has no active workspace');
    await call('window', 'move-to-workspace', window.id, workspace);
    await showHUD(`Moved window to ${target.name}`);
  } catch (error) {
    await showHUD(`OmniWM: ${(error as Error).message}`);
  }
}
