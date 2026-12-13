import { Clipboard, closeMainWindow, environment, launchCommand, LaunchType, showHUD } from '@vicinae/api';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export default async function Pick() {
  await closeMainWindow();
  try {
    const { stdout } = await run(join(environment.assetsPath, 'picker'), { timeout: 120_000 });
    const color = stdout.trim();
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid sampled color');
    await Clipboard.copy(color);
    await launchCommand({ name: 'convert', type: LaunchType.UserInitiated, context: { color } });
  } catch (error) {
    if ((error as { code?: number }).code !== 2) await showHUD('Could not pick a color');
  }
}
