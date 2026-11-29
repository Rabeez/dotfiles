import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

// NODE_OPTIONS also applies to child Node processes in upstream's test suite.
const env = {
  ...process.env,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --experimental-strip-types`,
  TMPDIR: process.env.OPENCODE_LSP_TEST_TMP ?? process.env.TMPDIR,
}
for (const args of [["test-opencode-lsp.js"], ["--test", "opencode_lsp.test.mjs", "sidebar.test.mjs"]]) {
  const result = spawnSync(process.execPath, args, {
    cwd: fileURLToPath(new URL(".", import.meta.url)), env, stdio: "inherit", timeout: 120000,
  })
  if (result.status !== 0) {
    if (result.error) console.error(result.error)
    process.exit(result.status ?? 1)
  }
}
