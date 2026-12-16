import { closeMainWindow, showHUD } from '@vicinae/api';
import { execFile } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);

export default async function continueNote() {
  try {
    await closeMainWindow();
    const running = await run('/usr/bin/pgrep', ['-u', String(process.getuid!()), '-x', 'Pane']).then(
      () => true,
      (error: { code?: number }) => {
        if (error.code === 1) return false;
        throw error;
      },
    );
    const reopen = () => run('/usr/bin/open', ['-b', 'dev.colemei.pane']);
    await reopen();
    if (!running) {
      // A cold launch parks the panel. An app reopen summons it without keyboard events.
      await setTimeout(500);
      await reopen();
    }
  } catch {
    await showHUD('Could not open Pane. Is it installed?');
  }
}
