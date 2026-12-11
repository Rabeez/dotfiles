# Local secrets

Put each API key in its own plaintext file under `~/dotfiles/Secrets/`. Use the exact filename expected by `_load_secret` in [`.zshrc`](../.zshrc), and put only the key in the file (no `export`, quotes, or variable name). Open a new Zsh shell to load it. Git ignores everything in this directory except this README and `.gitkeep`.

For example, `Secrets/opencode_api_key` should contain one line like the one below. This is a dummy value; replace it with your real key and set the file permissions to `600`.

```text
example-not-a-real-api-key
```