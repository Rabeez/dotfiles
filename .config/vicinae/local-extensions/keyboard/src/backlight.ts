import { environment, LocalStorage, showHUD } from '@vicinae/api';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { nextLevel } from './level';

const run = promisify(execFile);
const storageKey = 'last-nonzero-brightness';
export async function adjust(operation: 'increase' | 'decrease' | 'toggle') {
  try {
    const tool = join(environment.assetsPath, 'backlight');
    const { stdout } = await run(tool, ['get'], { timeout: 3000 });
    const current = Number(stdout.trim());
    if (!stdout.trim() || !Number.isFinite(current) || current < 0 || current > 1) throw new Error('Invalid backlight reading');
    const next = nextLevel(operation, current, await LocalStorage.getItem<number>(storageKey));
    await run(tool, ['set', String(next)], { timeout: 3000 });
    if (next > 0 || current > 0) await LocalStorage.setItem(storageKey, next > 0 ? next : current);
    await showHUD(`Keyboard brightness: ${Math.round(next * 100)}%`);
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    await showHUD(`Keyboard brightness: ${reason}`);
  }
}
