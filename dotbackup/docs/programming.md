# Back up and recover Programming

Configure a native rclone B2 remote named `backblaze-main` with the default endpoint and a dedicated Programming key. Set `DOTFILES_B2_DEST` or write a single destination line to `dotbackup/destination.local` (mode `600`): `backblaze-main:BUCKET/Programming[/subpath]`. Use the real bucket and optional subpath in place of the example. Do not point this workflow at [bookmark storage](bookmarks.md).

## Back up

```sh
dotbackup backup programming_data
dotbackup backup programming_data --online
```

The first command makes a local plan. `--online` inventories `~/Programming` and shows proposed changes against B2 without writing. If the destination and comparison are correct, rerun with `--apply` and confirm in the terminal. The transfer uses checksums, skips symlinks and the exclusions in [the manifest](../manifest.json), and retains remote-only files. This is a latest copy, not a point-in-time snapshot; don't prune the bucket to simulate sync.

## Recover

```sh
dotbackup restore programming_data --online
```

Review the remote file count, size, and free-space check. Rerun with `--apply` and confirm to stage an isolated, verified download. `~/Programming` stays untouched. Review the output directory before copying files by hand. If `INCOMPLETE` remains, don't treat the download as verified; diagnose the failure and retry into a new staging directory. Remote operations may incur charges.
