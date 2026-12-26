# Vicinae configuration

Vicinae is an action finder, not a second desktop. Explicit aliases should win when I know what I want, with apps easy to find when I do not. The launcher follows the focused display and uses the macOS appearance to select Catppuccin Latte or Mocha.

The built-in pickers are designed around inspecting an item before copying it. The native patches put previews beside results, make matching text readable, and make copying the primary screenshot action. Those changes affect the app itself. Local extensions instead add discrete actions for things the stock launcher does not expose, without depending on a store or simulated keystrokes.

[Desktop workflow](../../docs/desktop.md#launch-search-and-copy) · [Extension and patch builds](../../docs/maintenance.md#maintain-vicinae)

## Expand text while typing

Open **Create Text Expansion** in the **Text Expansion** group. Set a trigger such as `;thanks` and the text it should insert. In another app, type the trigger to replace it immediately, without a popup or trailing space. Use an uncommon prefix to avoid accidental matches. **Manage Text Expansions** searches triggers and replacement text; press Return to edit the selected entry. The action menu can also duplicate or remove it.

Vicinae must be running. The first time you open either Text Expansion command, follow the macOS prompts for **Accessibility**, then **Input Monitoring**. If macOS does not show a prompt, check both permissions under **System Settings → Privacy & Security** for `/Applications/Vicinae.app`. Reopen Vicinae if macOS asks. Expansion does not work while macOS Secure Input is active. It is separate from macOS Text Replacements; nothing is imported or disabled there.

### Move expansions to another Mac

The [pinned app build](../../docs/maintenance.md#build-the-native-picker-patch) and [launcher settings](settings.json) restore the commands. With Vicinae quit, copy only `~/.local/share/vicinae/snippets/snippets.json` to a private backup, outside this repository. On the new Mac, quit Vicinae, keep a copy of any existing `snippets.json`, and put the backup at the same path. This replaces the list; it does not merge. Reopen Vicinae, check the list in **Manage Text Expansions**, and type one of the triggers in a scratch document after granting permissions. The snippet file can contain private text and is not captured by `dotbackup`.
