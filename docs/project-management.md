# Project management

[Contents](../README.md) · [Keyboard shortcuts](keyboard.md) · [Terminal multiplexers](multiplexers.md) · [Terminal usage](terminal.md)

Rex is my persistent project manager. A project is a directory; a workspace is a named terminal session attached to that work. I can leave an editor, a shell, and an agent open in one workspace, switch to another project, and come back to the same tabs and panes. Switching is not closing, and returning to an existing session does not rerun its startup command.

These actions use the same prefix: press `Ctrl+A`, release it, then press the action key. The screenshots show Rex, my primary setup.

## Open an existing project

`Ctrl+A`, then `f` opens **Open Project**. I can pick a [saved project](../.config/rex/saved-projects.lua) or a directory I have visited through zoxide. If that directory already has an open workspace, Rex offers to switch to it or create another session for the same directory. If it is not open, Rex starts a session there. A saved project can also run a startup command on creation.

![Rex Open Project picker with the saved dotfiles project highlighted](assets/terminal/projects/open-project.png)

## Switch between running projects

`Ctrl+A`, then `w` opens **Switch Workspace**, which lists running sessions rather than directories. `Cmd+L` jumps straight back to the previous session. For visual navigation, I toggle the Rex sidebar with `Cmd+S` and select the tab I want under its project. The other projects keep running while I switch.

![Rex sidebar showing the Editor, Reference notes, and Pi tabs under a Field Notes session](assets/terminal/projects/sidebar.png)

## Start an empty project

`Ctrl+A`, then `n` opens **New Project Workspace**. I give it a name such as `field-notes`; Rex creates `~/Programming/Probe/field-notes`, initializes an empty Git repository, and opens a session there. For an existing directory I use **Open Project** instead.

![Rex New Project Workspace dialog with field-notes entered](assets/terminal/projects/new-project.png)

## Start from a Git repository

`Ctrl+A`, then `g` opens **Git Clone into Probe**. I choose **Shallow** for the latest commit or **Full** for the history, then enter the clone URL. Rex opens a session for the repo and runs the clone in its terminal, so I can see the progress before working in the checkout. The destination is `~/Programming/Probe/<repo-name>`; Rex refuses to overwrite an existing destination.

![Rex Clone Depth picker with Shallow and Full options](assets/terminal/projects/clone-depth.png)

## Jump to a running agent

`Ctrl+A`, then `a` opens **Switch Agent**. Instead of finding the project and then hunting for its pane, I can filter the running agents directly. The picker shows the agent and its state. Selecting a result brings that session and the exact pane into focus; it does not start another agent or send a prompt.

![Rex Switch Agent picker showing an idle Pi session for Field Notes](assets/terminal/projects/switch-agent.png)

## The same workflow in Ghostty and tmux

Ghostty with tmux is my backup setup. The same core keys open projects, switch sessions, create or clone projects, and find agents. Sesh supplies the project and session pickers, and tmux-scout supplies agent state. Those sessions and saved projects are separate from Rex. See [Terminal multiplexers](multiplexers.md) for the common shortcuts and the few host-specific differences.
