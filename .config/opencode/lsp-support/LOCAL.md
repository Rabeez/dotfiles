# OpenCode V2 LSP integration

This local integration doesn't depend on Pi at runtime. [The vendored README](README.md) describes upstream (`e055c985c4aeef9a557093832bf2c36fbe99a549`; [license](LICENSE)); the local entry points are [local.ts](local.ts) and [tui.tsx](tui.tsx).

```text
Shared LSP manifest -> sync -> OpenCode launch settings
                               |-- local.ts starts/syncs LSP clients
                               `-- tui.tsx reads running-client status
```

## Repair or check

[Mac setup](../../../docs/setup-new-mac.md) installs the locked parser. For a standalone repair (Node 24+ recommended):

```sh
npm ci --ignore-scripts --prefix "$HOME/.config/opencode/lsp-support"
```

Reload OpenCode, then run `opencode api get /api/plugin` and look for `opencode-lsp-support`. Language servers are separate: change launch entries in the [shared manifest](../../../custom_agent_stuff/config/lsp.json), then [sync](../../../custom_agent_stuff/README.md#deploy-and-sync). [Root markers](src/opencode_lsp_roots.ts) define local defaults.

From the repo root, with the configured servers installed, run the check against disposable paths:

```sh
OPENCODE_LSP_TEST_TMP="${TMPDIR:-/tmp}" bash .config/opencode/lsp-support/opencode_lsp_setup.sh
```

For a live check, edit an invalid disposable file, fix it, and check both automatic and explicit diagnostics.

## Maintainer contracts

- `lsp_diagnostics` synchronizes on-disk content; successful writes and patches get bounded automatic feedback. Timeouts and unsupported reports are **unconfirmed**, not clean. An empty snapshot isn't a test pass. See [diagnostics](src/opencode_lsp_diagnostics.ts) for caps and freshness.
- Review project overrides before trusting them. They can launch executables with OpenCode's privileges; root checks aren't a sandbox, and the plugin's config reader isn't the canonical merged config.
- Sidebar status is read-only and shows only activated LSPs. Keep native `todowrite` lifecycle and the revert boundary intact even when custom UI suppresses the native view.
