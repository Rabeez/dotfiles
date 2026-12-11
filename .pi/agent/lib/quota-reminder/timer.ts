export const MAX_WAIT_MS = 8 * 24 * 60 * 60_000;
const RESET_GRACE_MS = 15_000;
const RECHECK_MS = 60_000;
const MAX_RECHECKS = 3;
const MAX_READS = 8;

export interface QuotaWindow {
  key: string;
  exhausted: boolean;
  resetsAt: number | undefined;
}

export interface QuotaSnapshot {
  windows: QuotaWindow[];
  blocked: boolean;
  hardCap: boolean;
}

export type QuotaRead = (signal: AbortSignal) => Promise<QuotaSnapshot | undefined>;

interface Runtime {
  now(): number;
  schedule(callback: () => void, delay: number): () => void;
}

const system: Runtime = {
  now: Date.now,
  schedule: (callback, delay) => {
    const timer = setTimeout(callback, delay);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

interface Wait {
  controller: AbortController;
  disarm?: () => void;
  due?: number;
}

export class QuotaReminder {
  private current?: Wait;
  private readonly clock: Runtime;

  constructor(clock: Runtime = system) {
    this.clock = clock;
  }

  status(): { due?: number } | undefined {
    return this.current && { due: this.current.due };
  }

  cancel(): void {
    const wait = this.current;
    this.current = undefined;
    wait?.disarm?.();
    wait?.controller.abort();
  }

  start(options: {
    estimate?: number;
    read: QuotaRead;
    notify: (verified: boolean) => void;
    idle: () => boolean;
  }): void {
    this.cancel();
    const wait: Wait = { controller: new AbortController() };
    this.current = wait;
    const deadline = this.clock.now() + MAX_WAIT_MS;
    const knownWindows = new Set<string>();
    let observedBlock = false;
    let rechecks = 0;
    let reads = 0;

    const finish = (verified?: boolean) => {
      if (this.current !== wait) return;
      this.cancel();
      if (verified !== undefined) options.notify(verified);
    };
    const schedule = (due: number, callback: () => void) => {
      if (this.current !== wait) return;
      if (!Number.isFinite(due) || due > deadline) return finish();
      wait.due = due;
      wait.disarm = this.clock.schedule(callback, Math.max(0, due - this.clock.now()));
    };
    const checkAt = (due: number) => schedule(due, () => { void check(false); });
    const boundedRecheck = () => {
      if (rechecks >= MAX_RECHECKS) return false;
      rechecks += 1;
      checkAt(this.clock.now() + RECHECK_MS);
      return true;
    };

    const check = async (initial: boolean): Promise<void> => {
      if (this.current !== wait) return;
      if (!initial && !options.idle()) {
        checkAt(this.clock.now() + RESET_GRACE_MS);
        return;
      }
      if (reads >= MAX_READS) return finish();
      reads += 1;
      let snapshot: QuotaSnapshot | undefined;
      try {
        snapshot = await options.read(wait.controller.signal);
      } catch {
        // Unavailable status is not evidence of recovery.
      }
      if (this.current !== wait) return;
      if (!initial && !options.idle()) {
        checkAt(this.clock.now() + RESET_GRACE_MS);
        return;
      }
      if (snapshot?.hardCap) return finish();
      const windows = snapshot?.windows ?? [];
      const blocked = windows.filter((window) => window.exhausted);
      const now = this.clock.now();
      if (blocked.length > 0) {
        observedBlock = true;
        for (const window of windows) knownWindows.add(window.key);
        const future = blocked.flatMap((window) => window.resetsAt && window.resetsAt > now ? [window.resetsAt] : []);
        if (future.length) return checkAt(Math.max(...future) + RESET_GRACE_MS);
        // A limit can remain stale briefly after its advertised reset. Only
        // recheck an untimed block if we already have a reason to expect a reset.
        if (!initial && boundedRecheck()) return;
        if (!initial) return finish();
      }
      if (initial) {
        if (options.estimate === undefined) return finish();
        return checkAt(Math.max(now, options.estimate) + RESET_GRACE_MS);
      }
      if (snapshot?.blocked) {
        if (!boundedRecheck()) finish();
        return;
      }
      const complete = snapshot && observedBlock && [...knownWindows].every((key) => windows.some((window) => window.key === key));
      if (complete) return finish(true);
      if (!snapshot && observedBlock && boundedRecheck()) return;
      finish(false);
    };
    void check(true);
  }
}

export function terminalNotification(title: string, body: string): string {
  // OSC 777 is delimited by semicolons and BEL. Never let display strings inject escapes or delimiters.
  const field = (text: string) => text.replace(/[;\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 200);
  return `\x1b]777;notify;${field(title)};${field(body)}\x07`;
}
