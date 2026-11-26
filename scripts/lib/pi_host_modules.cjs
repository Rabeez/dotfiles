// Resolve package roots from Pi's real executable while retaining host identity.
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

function packageRoot(entry, name) {
  let dir = path.dirname(fs.realpathSync(entry));
  while (true) {
    const manifest = path.join(dir, "package.json");
    if (fs.existsSync(manifest) && JSON.parse(fs.readFileSync(manifest, "utf8")).name === name) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`Cannot find ${name} from ${entry}`);
    dir = parent;
  }
}

function hostModules(entry) {
  const agent = packageRoot(entry, "@earendil-works/pi-coding-agent");
  const requireHost = createRequire(path.join(agent, "package.json"));
  const tui = packageRoot(requireHost.resolve("@earendil-works/pi-tui"), "@earendil-works/pi-tui");
  const codemode = packageRoot(requireHost.resolve("@earendil-works/pi-codemode"), "@earendil-works/pi-codemode");
  return [agent, tui, codemode];
}

module.exports = { packageRoot, hostModules };
if (require.main === module) {
  try {
    process.stdout.write(hostModules(process.argv[2]).join("\n") + "\n");
  } catch (error) {
    console.error(`Pi SDK resolution failed: ${error.message}`);
    process.exitCode = 1;
  }
}
