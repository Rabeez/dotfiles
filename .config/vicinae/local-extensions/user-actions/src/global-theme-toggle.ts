import { showHUD } from '@vicinae/api';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { toggleTheme } from './theme-toggle';

const run = promisify(execFile);

export default async function globalThemeToggle() {
  try {
    const uid = process.getuid?.();
    if (uid === undefined) throw new Error('Could not determine the current user');
    await toggleTheme(run, homedir(), uid);
    await showHUD('Global theme switched');
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim().split('\n').filter(Boolean).pop();
    await showHUD(`Global Theme Toggle failed${reason ? `: ${reason}` : ''}`);
  }
}
