# Install Obsidian vault settings

Close Obsidian and back up your existing vault settings first. Copy only the files you want from this directory into the **vault root**, not into your home directory. Review the merge rather than replacing an existing `.obsidian/` wholesale.

```text
YOUR-VAULT/
|-- .obsidian/      Vault settings and theme config
`-- .obsidian.vimrc Vim mappings
```

Reopen the vault and verify the settings. If a theme is missing, reinstall it from Obsidian rather than copying plugin or cache state from another vault. Stow doesn't manage this directory.
