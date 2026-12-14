import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { installWorkInstructions } from "../extensions/work-instructions.ts";

test("work rules load once per session; notices are UI-only and failures stay visible", async () => {
  const home = await mkdtemp(join(tmpdir(), "pi-work-instructions-"));
  try {
    const cwd = join(home, "dotfiles_WORK", "scripts");
    const file = join(home, "dotfiles_WORK", "INSTRUCTIONS_FOR_WORK.md");
    await mkdir(cwd, { recursive: true });
    const handlers: Record<string, Function> = {};
    const entries: any[] = [];
    let renderer: Function = () => undefined;
    const pi = {
      on(name: string, handler: Function) { handlers[name] = handler; },
      registerEntryRenderer(_name: string, render: Function) { renderer = render; },
      appendEntry(customType: string, data: unknown) { entries.push({ type: "custom", customType, data }); },
    };
    const ctx = { cwd, hasUI: true, sessionManager: { getBranch: () => entries } };
    installWorkInstructions(pi as never, home);
    const start = () => handlers.session_start({}, ctx);
    const prompt = () => {
      const options: { sections?: Record<string, string> } = {};
      handlers.before_agent_start({ systemPromptOptions: options });
      return options.sections?.work_instructions;
    };
    await start();
    assert.equal(prompt(), undefined);
    assert.equal(entries.length, 0);

    await writeFile(file, "Private rules\nFull text\n");
    await start();
    assert.equal(prompt(), "Private rules\nFull text\n");
    assert.deepEqual(entries[0].data, { status: "loaded" });
    const theme = { fg: (color: string, text: string) => `[${color}] ${text}` };
    assert.match(renderer(entries[0], {}, theme).render(80).join(""), /\[warning\] Work instructions loaded/);
    await writeFile(file, "Updated rules");
    assert.equal(prompt(), "Private rules\nFull text\n");
    await start();
    assert.equal(prompt(), "Updated rules");
    assert.equal(entries.length, 1);

    await rm(file);
    await mkdir(file);
    await start();
    assert.equal(prompt(), undefined);
    assert.deepEqual(entries[1].data, { status: "failed", code: "EISDIR" });
    assert.match(renderer(entries[1], {}, theme).render(80).join(""), /\[error\].*EISDIR/);
    await handlers.session_start({}, { ...ctx, cwd: join(home, "dotfiles_WORK-copy") });
    assert.equal(entries.length, 2);
    assert.equal(prompt(), undefined);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
