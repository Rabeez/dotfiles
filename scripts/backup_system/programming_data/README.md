# Recover or back up Programming data

Backblaze is separate from [Mac setup](../../../docs/setup-new-mac.md). This is a content backup, not a full filesystem image.

## Configure access

Install gum, rclone, and jq. Configure a native B2 rclone remote named `backblaze-main` with a B2 application key. Use list/read access for recovery and write access for backup; the workflow doesn't need to delete objects. Put `backblaze-main:YOUR-BUCKET/your-prefix` in the ignored `destination.local` beside these scripts, or set `DOTFILES_B2_DEST`. Use a bucket **and** prefix; a whole bucket is rejected.

## Share the bucket with bookmarks

On this Mac, Programming uses `Programming/` in `main-bucket-for-lifetime`. [Bookmark backup and Floccus](../bookmarks/README.md) use only `Bookmarks/live/helium.xbel` in that same bucket, with separate scoped keys. Keep `DOTFILES_B2_DEST` under `Programming/`: the script refuses a bucket root but does not reject other prefixes. The Programming preview may count both workloads in its bucket-wide storage estimate; transfers still target only the configured prefix. Don't apply bucket-wide lifecycle cleanup: it can remove versions both workflows need for recovery.

## Recover to a separate directory

Preview available data and local free space:

```sh
restore programming_data
```

To preview an older B2 view, use `restore programming_data --at 2026-01-01T00:00:00Z` with your actual UTC recovery time. This reconstructs a historical view, not an atomic snapshot. Expired versions and hard-deleted objects cannot be recovered.

Apply the current view with the command below, or keep your `--at` argument to apply the historical view you just previewed. Confirm the download when prompted:

```sh
restore programming_data --apply
```

![Restore inventories data and checks disk space before prompting. Only a confirmed download creates an isolated copy, which must pass verification before any manual merge.](../../../docs/programming-restore.png)

Restore never writes into `~/Programming`. It creates `~/Programming-restore.*/Programming` after confirmation and reads the remote content again to verify it (extra network and possible egress, not a second local copy). If the download or verification fails, the isolated directory retains `INCOMPLETE`; do not merge it. Inspect the verified copy before merging manually.

## Back up without pruning

Close programs writing to `~/Programming`, then preview the upload:

```sh
backup programming_data
```

Add `--apply` and confirm once the comparison looks right:

```sh
backup programming_data --apply
```

Backup uses checksum-based `rclone copy`, not `sync`: it keeps remote-only files, verifies the uploaded tree, and prints a UTC recovery reference. Keep B2 version retention enabled. Free-tier headroom is 10 decimal GB minus all versions in this bucket, not an account billing estimate. There is no automatic pruning.

Symlinks, empty directories, `node_modules`, `.pixi`, permissions, and extended attributes aren't recovered. Keep an independent backup such as encrypted Time Machine for filesystem fidelity. Neither operation creates a second cloud prefix.
