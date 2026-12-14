const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { hostModules } = require("../lib/pi_host_modules.cjs");

test("Homebrew SDK links follow a new keg without rebinding and ignore other Pi installs", (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "pi-host-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, text = "") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  function keg(name) {
    const dir = path.join(root, "Cellar/pi-coding-agent", name);
    const agent = path.join(dir, "libexec/lib/node_modules/@earendil-works/pi-coding-agent");
    const tui = path.join(agent, "node_modules/@earendil-works/pi-tui");
    const codemode = path.join(agent, "node_modules/@earendil-works/pi-codemode");
    for (const pkg of [agent, tui, codemode]) {
      write(path.join(pkg, "package.json"), JSON.stringify({ name: `@earendil-works/${path.basename(pkg)}` }));
    }
    write(path.join(tui, "index.js"));
    write(path.join(agent, "cli.js"));
    write(path.join(dir, "bin/pi"));
    fs.mkdirSync(path.join(dir, "libexec/bin"));
    fs.symlinkSync(path.join(agent, "cli.js"), path.join(dir, "libexec/bin/pi"));
    return { dir, bin: path.join(dir, "bin/pi"), packages: [agent, tui, codemode] };
  }

  const first = keg("1.6.1");
  const second = keg("1.10.0");
  const opt = path.join(root, "opt/pi-coding-agent");
  fs.mkdirSync(path.dirname(opt));
  fs.symlinkSync(first.dir, opt);
  const links = hostModules(first.bin, opt);
  assert(links.every((link) => link.startsWith(`${opt}/`)));
  assert.deepEqual(links.map((link) => fs.realpathSync(link)), first.packages);
  assert.deepEqual(hostModules(second.bin, opt), second.packages);

  fs.unlinkSync(opt);
  fs.symlinkSync(second.dir, opt);
  fs.rmSync(first.dir, { recursive: true });
  assert.deepEqual(links.map((link) => fs.realpathSync(link)), second.packages);
  assert.deepEqual(hostModules(second.bin, opt), links);
});
