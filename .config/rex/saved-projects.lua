-- Rex's saved projects, ported from ../sesh/sesh.toml.
-- startup_command is optional trusted Zsh code, run once in a new session.
return {
  { name = "Downloads", path = "~/Downloads", startup_command = "yazi" },
  {
    name = "Screenshots",
    path = "~/Pictures/Screenshots",
    startup_command = "YAZI_CONFIG_HOME=~/.config/yazi-screenshots yazi",
  },
  { name = "dotfiles", path = "~/dotfiles", startup_command = "nvim" },
  {
    name = "Obsidian Main Vault",
    path = "~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian Main",
  },
  {
    name = "PKM Vault",
    path = "/Users/rabeezriaz/Library/Mobile Documents/com~apple~CloudDocs/Personal Knowledge Vault",
  },

  { name = "Spotify Music", path = "~/", startup_command = "spotify_player" },
}
