# Back up or restore installed tools

From Zsh, run `backup external_tools` to preview capture or `restore external_tools` to preview the saved inputs. After reviewing the preview, add `--apply`. You can also run `./backup.sh` and `./restore.sh` from this directory with the same flags.

```text
Capture: installed tools -> package manifests + untracked report
Restore: Brewfile -> needed post-install hooks -> language packages
Manual:  Miscfile (not installed by the script)
```

- **Before restore:** install gum, ensure registry access, and sign into the Mac App Store for `mas` entries. Activate the intended fnm Node version and make pnpm available; [Mac setup](../../../docs/setup-new-mac.md) does this before package restore. Other managers are needed only for nonempty manifests.
- **After capture:** review the [manifests and untracked report](backups/) before publishing. A failed inventory retains its previous file and reports failure. An empty manifest is valid. Keep [the manual list](backups/Miscfile) curated.
- **Restore boundaries:** Homebrew and needed hooks run before the language-manager preflight. A failure there can leave earlier installs in place. Manifests usually save names, not exact versions; restore doesn't remove extra tools or restore licenses and accounts.

## Maintainer notes

[`restore.sh`](restore.sh) owns hook order and manager checks. Keep [hooks](post_install/) idempotent and out of shell startup files; Worktrunk checks its Zsh integration rather than appending startup code. Use the same npm prefix and Node version for capture and restore. Go inventory uses build metadata rather than guessing package names from binaries.
