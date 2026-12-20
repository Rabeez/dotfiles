# Remaining backup and restore blockers

| Remaining item | Blocker |
| --- | --- |
| Helium extensions without an export | The [manifest](../../backups/external_tools/helium-extensions/manifest.json) records names and IDs; empty `exports` means no reviewed export is available. Export any missing custom options from the extension itself and add the file through the [backup inbox](external-tools.md#helium-extension-exports). Manual install and import are intentional. |
| Finder favorites on a different home path or macOS major version | The private favorites archive is captured, but the restore rejects changed home paths or major versions. It also needs a protected off-device copy because Git excludes it. |
| Unresolved file and URL handlers | Known defaults are tracked and prior entries survive an unresolved capture. Registrations with no usable default need a choice only if you use them. See [how to maintain file and URL defaults](external-tools.md#maintain-file-and-url-defaults). |
| Calibre settings outside the reviewed files | Four plugin archives, six conversion files, the server list template, KOReader options, and reviewed preferences have a restore path. Full coverage is not established for settings outside those inputs. Credentials, device bindings and server-user records need separate recovery; library-level settings stay with the iCloud library. |
| Hardware-specific display policy | BetterDisplay’s portable menu choices are backed up, not per-display hardware IDs and calibrations. Restoring physical-display rules would need matching by capabilities or a supported app import. |
| Unreviewed native or app preference formats | Safari/Preview and IINA/Transmission restore the reviewed keys and files, not unknown sandbox or plugin stores. No specific missing value was found for the excluded databases. |
| Unverified installers | See the [untracked install list](../../backups/external_tools/untracked_report.txt). These apps and tools cannot be reliably reinstalled from the current manifests. Gatekeeper still requires an eligible build. |
| Off-device copies | The updated repo and private Finder archive have not been published or verified retrievable off-device. |
