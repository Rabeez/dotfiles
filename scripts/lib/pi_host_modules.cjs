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

function hostModules(entry, brewPrefix) {
  // Homebrew's outer bin/pi is a shell wrapper, not the JS package entry.
  const real = fs.realpathSync(entry);
  const brewEntry = path.resolve(path.dirname(real), "../libexec/bin/pi");
  if (fs.existsSync(brewEntry)) entry = brewEntry;
  const agent = packageRoot(entry, "@earendil-works/pi-coding-agent");
  const requireHost = createRequire(path.join(agent, "package.json"));
  const tui = packageRoot(requireHost.resolve("@earendil-works/pi-tui"), "@earendil-works/pi-tui");
  // Codemode exposes subpaths only, so resolving its bare entry is invalid.
  const codemode = requireHost.resolve.paths("@earendil-works/pi-codemode")
    .map((dir) => path.join(dir, "@earendil-works/pi-codemode"))
    .find((dir) => fs.existsSync(path.join(dir, "package.json")));
  if (!codemode) throw new Error("Cannot locate host pi-codemode");
  const roots = [agent, tui, codemode];
  // Keep links under Homebrew's stable opt prefix, but only if it points at
  // the same keg as the selected executable (not an alternate Pi on PATH).
  if (!brewPrefix) return roots;
  const brewBin = path.join(brewPrefix, "bin/pi");
  if (!fs.existsSync(brewBin) || fs.realpathSync(brewBin) !== real) return roots;
  const keg = fs.realpathSync(brewPrefix);
  return roots.map((root) => {
    const relative = path.relative(keg, root);
    if (relative === ".." || relative.startsWith(`..${path.sep}`)) return root;
    return path.join(brewPrefix, relative);
  });
}

module.exports = { packageRoot, hostModules };
if (require.main === module) {
  try {
    process.stdout.write(hostModules(process.argv[2], process.argv[3]).join("\n") + "\n");
  } catch (error) {
    console.error(`Pi SDK resolution failed: ${error.message}`);
    process.exitCode = 1;
  }
}
