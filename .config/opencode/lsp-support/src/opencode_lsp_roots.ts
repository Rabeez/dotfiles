// Match the user's declarative Pi root rules without depending on Pi at runtime.
export const ROOT_MARKERS: Record<string, string[]> = {
  pyrefly: ["pyproject.toml", "pixi.toml", "setup.py", "requirements.txt", ".git"],
  ruff: ["pyproject.toml", "ruff.toml", ".ruff.toml", "pixi.toml", ".git"],
  "typescript-language-server": ["package.json", "tsconfig.json", "jsconfig.json", ".git"],
  gopls: ["go.work", "go.mod", ".git"],
  "rust-analyzer": ["Cargo.toml", "rust-project.json", ".git"],
  "lua-language-server": [".luarc.json", ".luarc.jsonc", ".git"],
  "bash-language-server": [".git"],
  "json-language-server": ["package.json", ".git"],
  "yaml-language-server": [".git"],
  taplo: ["taplo.toml", ".taplo.toml", ".git"],
  clangd: ["compile_commands.json", ".clangd", ".git"],
}
