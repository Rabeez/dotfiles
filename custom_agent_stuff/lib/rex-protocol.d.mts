export function resumeSequence(body: string, token: string): string;
export function resumeReport(
  token: string,
  pid: number,
  now: number,
  target?: { argv: string[]; cwd: string },
): string;
export function notificationTestSequence(app: "pi" | "opencode", title: string): string;
