import { join } from 'node:path';

const rexCli = 'Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex';

type Run = (file: string, args: string[], options: { timeout: number }) => Promise<unknown>;

export async function toggleTheme(run: Run, home: string, uid: number): Promise<void> {
  let rexRunning = true;
  try {
    await run('/usr/bin/pgrep', ['-u', String(uid), '-x', 'Rex'], { timeout: 3000 });
  } catch (error) {
    if ((error as { code?: unknown }).code !== 1) throw error;
    rexRunning = false;
  }
  if (rexRunning) {
    // A failed action might have partially applied the theme. Never toggle again via tmux.
    await run(join(home, rexCli), ['--autostart=false', '--timeout=60s', 'do', 'global_theme_toggle'], { timeout: 65_000 });
  } else {
    // The command bound to tmux prefix + T, without sending keystrokes.
    await run(join(home, 'dotfiles/scripts/global_theme_switcher/set-theme.sh'), ['toggle'], { timeout: 65_000 });
  }
}
