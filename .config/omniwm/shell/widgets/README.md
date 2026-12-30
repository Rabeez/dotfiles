# Local OmniShell widgets

These Luau widgets are composed by the [local shell layout](../shell.luau). **Workspace Indices** and **Status Indicator** keep workspace and activity state visible; **Hidden Bar** keeps less frequently used menu items reachable without filling the strip. **Local Weather**, **Brew Outdated**, and **Analog World Clock** show compact summaries and fetch detail outside the render path.

They run in OmniShell, not the Vicinae launcher. Use the shared hover treatment, retain native menus where available, and prefer a clear stale state over hiding a failed data fetch. Some providers need approval in OmniShell and their own system permissions. See the [maintainer rules](../../AGENTS.md) for version and live checks rather than assuming a loaded widget renders correctly.

## Agent Usage

Hover over the OpenAI icon left of World Clock for the provider and quota remaining. Click for 5-hour, weekly, and credit donuts, plus active days, sessions, and tokens by model. Each quota donut shows how long until that allowance replenishes and the local date and time. Orange means the reported quota is exhausted and no usable credits were reported. The standalone CLI tested here reports quota windows but no credit balance, so the popup says **Not reported** rather than showing zero.

The popup keeps the last good snapshot visible during refresh. It checks every 30 seconds and on click. On a cold start without a successful snapshot, it shows placeholders; on failure, it leaves the previous readings visible and retries on the next check or click.

On a new Mac, restore the standalone `pi-quotas` CLI from the [PNPM inventory](../../../../backups/external_tools/PNPMfile) and deploy the OmniWM dotfiles. This is not the Pi `@latentminds/pi-quotas` extension. Sign in to Codex in Pi or Codex CLI, and run `pi-quotas --json` to confirm the Codex provider succeeds. The widget needs `/usr/bin/python3` from Command Line Tools or Xcode. Widget settings are tracked here; credentials, session history, and the cache under `~/Library/Caches/local-omniwm/` are not restored.

The bar uses the [OpenAI Codicon](https://github.com/microsoft/vscode-codicons/blob/main/src/icons/openai.svg) by Microsoft ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), the same shape as ``, rendered as a vector so it works with older Nerd Fonts. The popup uses the [Codex mark from Lobe Icons](https://lobehub.com/icons/codex).

## Local Weather

Hover for current conditions and advisories. Click for the next six hours and seven days, a daylight arc with sunrise and sunset, and a moon disc with estimated phase and illumination. The bar, tooltip, and popup share one Open-Meteo forecast. The popup keeps the last good forecast visible during refresh or failure; click the footer’s refresh button to retry without closing it.

Orange means a condition from now through the next six forecast hours crossed a widget threshold, not that an official warning was issued. Thresholds include thunderstorm and freezing-precipitation codes, heavy rain codes or 7.5 mm of hourly precipitation, gusts of 60 km/h or more, temperature or apparent temperature of 40 °C or more, UV index of 6 or more, and visibility of 1 km or less.

On a new Mac, reinstall CoreLocationCLI from the [Brewfile](../../../../backups/external_tools/Brewfile), deploy the OmniWM dotfiles, and allow Location Services when prompted. The widget needs `/usr/bin/python3` from Command Line Tools or Xcode; it no longer needs separate OmniShell Programs approval. Location falls back to the last successful forecast if permission or the network is unavailable. The cache is local and not restored.

## World Clock

The popup shows a Natural Earth 1 map above the clock list. The city matching Weather’s recent location is a solid accent dot. Other cities are hollow, both on the map and in the list. If the current city is unknown or not listed, all markers are hollow. New or uncached cities appear on the map after their coordinates resolve; previously resolved dots stay visible during refresh. The map itself works offline and uses [Natural Earth public-domain coastline and boundary data](https://www.naturalearthdata.com/about/terms-of-use/).

## Compact Stats

Hover anywhere on the button for GPU, CPU, and RAM percentages. Click for the one-minute usage trends and live process rankings, with Disk and Network throughput below. Memory pressure is marked elevated from 80% and high from 90%. The process lists show up to ten active entries from the counters macOS makes available without administrator privileges. GPU process counters require a driver that exposes `AppUsage`.

On a new Mac, install OmniWM from the [Brewfile](../../../../backups/external_tools/Brewfile), deploy these dotfiles, then approve **Stats Sampler** under **OmniWM Settings → Network & Permissions → Programs**. Approval is local to the executable digest and path. The sampler requires macOS's `/usr/bin/python3` (Command Line Tools or Xcode), with no Python packages to install. No samples need to be backed up.

The [button and native popup](compact-stats/) use built-in metric feeds. In OmniWM 0.9.5 the component bar wrapper cannot supply a native popout, so the layout mounts a [zero-size companion component](compact-stats-sampler/) to own the provider. It publishes one short-lived IPC variable. The popups label their last good process or energy rankings during sampler gaps and continue showing built-in readings if the provider stops or is unapproved.

## Battery details

Click the battery to see charge, power source, and macOS’s estimate of time remaining or time to full. macOS may withhold an estimate while it settles; the widget does not extrapolate from the charge percentage.

Below the details, the shared Stats Sampler ranks up to ten apps and processes by their recent attributed power. Nested helpers are grouped with their app. This ranking does not measure total battery draw, and some process counters are inaccessible without administrator privileges. There is no separate provider to install or approve.
