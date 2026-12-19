# Terminal usage

[Contents](../README.md) · [Project management](project-management.md) · [Keyboard shortcuts](keyboard.md)

Most of my day happens here: recall a command, find a file, check what it contains, or review a change. The same shell setup follows me from Rex to Ghostty and tmux. This page is about what happens **inside** a project; [Project management](project-management.md) covers opening and switching them.

My terminal tools follow the current [global Catppuccin palette](desktop.md#switch-appearance), switching between Latte and Mocha together. The prompt, previews, and diffs look like parts of the same setup.

## A prompt that shows the working context

[Starship](../.config/starship.toml) puts the directory and Git branch on the first line and leaves the second line for typing. In an active Pixi shell, the Python segment shows which interpreter I’m using and the Pixi segment names the environment. The environment label tells me I’m working inside the project’s environment rather than just sitting in its directory.

![Two-line Starship prompt in procgen showing the main branch, Python version, and active Pixi environment](assets/terminal/routine/starship-pixi.png)

My [Zsh alias](../.config/zsh/commands.zsh) uses eza for directory listings. Folders come first, file types have icons, and the size and modification date are easy to scan.

![The dotfiles prompt above a complete directory listing with icons and metadata](assets/terminal/routine/eza-listing.png)

## Edit, complete, and recall commands

[Zsh](../.config/zsh/README.md) uses vi mode for editing the command line. Autosuggestions surface familiar commands as I type, but I use **Tab** when I want valid choices for the command in front of me. The shell's completion widget supplies candidates and descriptions; fzf-tab makes them searchable. Descriptive completions help me tell options apart without leaving the prompt.

![The dotfiles prompt and fuzzy shell completion for dotbackup backup targets](assets/terminal/routine/shell-completion.png)

**Ctrl+R** asks a different question: what did I run before? fzf gives me the same fuzzy picker for history, shell completion, and interactive file selection. In history, **Ctrl+Y** copies the selected command without running it.

![The dotfiles prompt above the fuzzy command history picker](assets/terminal/routine/shell-history.png)

## Edit and browse files

[Neovim](../.config/nvim/README.md) is where I edit. [Yazi](../.config/yazi/README.md) is where I browse and decide what to open. The `y` shell wrapper makes the final directory the shell's working directory when I quit normally. The preview gets most of the space, and I can expand it without leaving the file list.

**Images and media.** A selected image is visible next to its filename. The preview rules also cover PDFs and notebooks, and I can use macOS Quick Look when I want a separate native preview window.

![Full Rex window with Yazi previewing the keyboard diagram](assets/terminal/routine/yazi-image.png)

**Markdown.** Yazi shows a rendered mddog image in Rex and a Glow text preview in terminal. This is for scanning docs without opening each file. Source files instead get a syntax-highlighted preview from `bat`.

![Full Rex window with Yazi previewing the rendered daily workflows guide](assets/terminal/routine/yazi-markdown.png)

## Read Markdown on its own

[mddog](../.config/mddog/) gives a document the whole pane. I use it when the layout matters: diagrams, math, images, and tables stay readable without switching to a browser. [`mdview`](../.config/nvim-mdview/README.md) is the read-only Neovim view for familiar motions, and [Glow](../.config/glow/) is the text-only choice for directory browsing or a narrower pane. It also renders Yazi’s Markdown previews in terminal.

![Full Rex window showing the dotfiles README rendered by mdd](assets/terminal/routine/mdd.png)

## Review and stage changes

`gg` opens [lazygit](../.config/lazygit/). I use it to see changed files beside the diff, stage individual hunks, and commit what I've reviewed. [Delta](../.config/delta/) is my configured Git diff viewer. It makes changes easier to scan with syntax highlighting, line numbers, and clearer hunk headers. [gh-dash](../.config/gh-dash/) is for following issues and pull requests after the work is on GitHub.

![Full Rex window with lazygit reviewing the dotfiles working tree](assets/terminal/routine/lazygit.png)

## Small CLI tools I reach for

| Tool | What I use it for |
| --- | --- |
| `fd` | Find files by name without walking ignored build directories by default. |
| `rg` | Search file contents, such as where a setting is declared or a function is used. |
| `zoxide` | Jump to familiar directories. It backs `cd` in my shell, so I can use a short name instead of typing the path. |
| `tokei` | Get a quick breakdown of a repo by language. The `cloc` alias also includes hidden files and sorts by code lines. |
| `pbcopy` and `pbpaste` | Move command output into the macOS clipboard and bring snippets back to the prompt. |

**Read code without opening an editor.** `bat` makes source and other text files easier to read at the prompt with syntax highlighting, line numbers, and a filename header. The same renderer backs code previews in Yazi and the shell's fzf file picker.

![Full Rex window with the two-line prompt and bat showing Neovim's multiplexer Lua config](assets/terminal/routine/bat-lua.png)

## Check how a command works

**Start with examples.** Tealdeer gives me common command patterns I can adapt. It’s usually faster than reading a reference when I just need a starting point.

![The dotfiles shell prompt and tldr examples for ripgrep](assets/terminal/routine/tldr-rg.png)

**Use the manual for details.** Zsh opens man pages in Neovim, where I can search longer references and navigate with familiar motions.

![Full Rex window with the grep manual in Neovim's man-page viewer](assets/terminal/routine/man-grep.png)

**Read flags at the prompt.** Zsh pipes command help through bat, making flags and headings easier to pick out without opening a separate viewer.

![Full Rex window showing the prompt and nvim --help highlighted by bat](assets/terminal/routine/bat-help.png)

## Run local tools with readable feedback

My local tools should make it clear what is happening and whether anything changed. I use [Gum](../scripts/lib/log.sh) throughout custom shell scripts and local CLIs for progress indicators, logs, and formatted output. The backup tool follows the same idea: a preview explains what it would capture and how to apply it, without writing anything. (See [Back up and restore](backup-and-restore.md) for the full backup workflow.)

![Rex pane showing the Starship prompt and dotbackup's macOS preferences preview](assets/terminal/mac-backup-preview.png)
