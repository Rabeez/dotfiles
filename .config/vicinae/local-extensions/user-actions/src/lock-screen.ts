import { closeMainWindow, environment, showHUD } from '@vicinae/api';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export default async function lockScreen() {
  try {
    await closeMainWindow();
    await run(join(environment.assetsPath, 'lock-screen'));
  } catch {
    await showHUD('Could not lock the screen');
  }
}
