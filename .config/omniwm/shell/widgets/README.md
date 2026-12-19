# Local OmniShell widgets

These Luau widgets are composed by the [local shell layout](../shell.luau). **Workspace Indices** and **Status Indicator** keep workspace and activity state visible; **Hidden Bar** keeps less frequently used menu items reachable without filling the strip. **Local Weather**, **Brew Outdated**, and **Analog World Clock** show compact summaries and fetch detail outside the render path.

They run in OmniShell, not the Vicinae launcher. Use the shared hover treatment, retain native menus where available, and prefer a clear stale state over hiding a failed data fetch. Some providers need approval in OmniShell and their own system permissions. See the [maintainer rules](../../AGENTS.md) for version and live checks rather than assuming a loaded widget renders correctly.
