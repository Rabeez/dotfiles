# Local OmniShell widgets

These Luau widgets are composed by the [local shell layout](../shell.luau). **Workspace Indices** and **Status Indicator** keep workspace and activity state visible; **Hidden Bar** keeps less frequently used menu items reachable without filling the strip. **Local Weather**, **Brew Outdated**, and **Analog World Clock** show compact summaries and fetch detail outside the render path.

They run in OmniShell, not the Vicinae launcher. Use the shared hover treatment, retain native menus where available, and prefer a clear stale state over hiding a failed data fetch. Some providers need approval in OmniShell and their own system permissions. See the [maintainer rules](../../AGENTS.md) for version and live checks rather than assuming a loaded widget renders correctly.

## Compact Stats

Hover anywhere on the button for GPU, CPU, and RAM percentages. Click for the one-minute usage trends and live process rankings, with Disk and Network throughput below. Memory pressure is marked elevated from 80% and high from 90%. The process lists show up to ten active entries from the counters macOS makes available without administrator privileges. GPU process counters require a driver that exposes `AppUsage`.

On a new Mac, install OmniWM from the [Brewfile](../../../../backups/external_tools/Brewfile), deploy these dotfiles, then approve **Stats Sampler** under **OmniWM Settings → Network & Permissions → Programs**. Approval is local to the executable digest and path. The sampler requires macOS's `/usr/bin/python3` (Command Line Tools or Xcode), with no Python packages to install. No samples need to be backed up.

The [button and native popup](compact-stats/) use built-in metric feeds. In OmniWM 0.9.5 the component bar wrapper cannot supply a native popout, so the layout mounts a [zero-size companion component](compact-stats-sampler/) to own the provider. It publishes one short-lived IPC variable; the popups ignore stale samples and keep the built-in readings available if the provider is stopped or unapproved.

## Battery details

Click the battery to see charge, power source, and macOS’s estimate of time remaining or time to full. macOS may withhold an estimate while it settles; the widget does not extrapolate from the charge percentage.

Below the details, the shared Stats Sampler ranks up to ten apps and processes by their recent attributed power. Nested helpers are grouped with their app. This ranking does not measure total battery draw, and some process counters are inaccessible without administrator privileges. There is no separate provider to install or approve.
