# Desktop

[Contents](../README.md) · [Keyboard shortcuts](keyboard.md) · [Set up a Mac](setup-new-mac.md)

## Switch windows and workspaces

OmniWM tiles app windows and keeps them in numbered workspaces. `Ctrl+1` through `Ctrl+9` switch workspace. Add `Shift` to move the focused window there instead. Use `Ctrl+Option+h/j/k/l` to focus a desktop tile. These are desktop windows, not terminal panes.

![OmniShell menu bar showing workspace 2, app controls, and status widgets](assets/desktop/omnishell-bar.png)

The OmniShell bar shows workspace indices and the focused app on the left. The right side shows the Hidden Bar control and status widgets such as sound, battery, weather, and clock. It is not the native macOS menu bar. Use `Ctrl+Option+M` for Menu Anywhere, or `Ctrl+Option+B` to toggle the OmniWM bar.

`Ctrl+Option+Space` opens the **OmniWM command palette**. Search here for window, workspace, and monitor actions, not for apps. `Option+Shift+O` opens Overview.

![OmniWM command palette filtered to actions for the focused window](assets/desktop/omniwm-palette.png)

The [window keymap](../.config/omniwm/config/keybindings.luau) owns tiling commands. [OmniWM settings](../.config/omniwm/settings.luau) own workspace rules, and the [OmniShell layout](../.config/omniwm/shell/shell.luau) owns the bar.

## Launch, search, and copy

Vicinae is the app launcher and picker host. It opens on OmniWM's focused display with the configured native patch.

| To do this | Use |
| --- | --- |
| Launch an app or run a named command | `Ctrl+Space`, then type its name |
| Find a copied item | `Option+V`. Type a query; `Return` copies the selected item. |
| Find a screenshot | `Option+S`. In the patched picker, `Return` copies without pasting. |
| Look up a color | **Search Catppuccin Palette**. `Return` copies HEX; the actions menu offers other formats. |
| Sample a color | **Pick Color** opens the macOS eyedropper, then a list of formats. |
| Return to a quick note | Search for **Continue Note** to reopen the last Pane note. |

![Vicinae Clipboard History with teal matches in the list and contrasting highlights in the text preview](assets/desktop/vicinae-clipboard.png)

Text results have a readable highlighted preview. The native picker patches also add color swatches and previews for links and local files. **Search Catppuccin Palette**, **Pick Color**, and **Continue Note** are local extensions, not built-in actions.

![Vicinae Catppuccin picker showing named Latte swatches and HEX values](assets/desktop/vicinae-colors.png)

## Take notes

**Pane** is for quick notes. Inside Pane, use `Cmd+N` to start a note and `Cmd+P` to find one. The patched build disables Pane's global summon shortcut without changing those in-app shortcuts or Vicinae's **Continue Note** action. A stock update can bring the global shortcut back.

![Pane showing a Field Notes checklist in its note popup](assets/desktop/pane-note.png)

**Obsidian** is separate. To move to another Mac, open the vault from its sync location and restore only the selected portable settings after installing Obsidian. The vault and its notes do not come from this repo. See [Obsidian on a new Mac](../dotbackup/docs/external-tools.md#obsidian-on-a-new-mac).

## Switch appearance

Choose **Global Theme Toggle** in Rex or Vicinae, or press `Ctrl+A`, then `Shift+T` in Rex or tmux. The shared switcher changes macOS appearance and updates tools that need an explicit theme change. Vicinae follows macOS appearance itself. The paired palettes are Catppuccin Latte and Mocha; terminal text uses Maple Mono where configured.

![Global theme switcher changes macOS appearance and app palettes, then publishes the mode for Zsh](assets/diagrams/theme-switch.png)

See [theme adapters and customizations](../scripts/global_theme_switcher/README.md), [manual desktop theme imports](../scripts/global_theme_switcher/desktop/README.md), and [updating patched apps](maintenance.md#update-apps).
