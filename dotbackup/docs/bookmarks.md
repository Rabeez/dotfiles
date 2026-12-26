# Encrypted bookmark publishing and recovery

Use the bookmark manager in your source browser to move and delete bookmarks. The next successful publish replaces the **whole** cloud root; it never merges cloud entries into the source. Older versions remain in B2. This is a manual publish followed by automatic, receive-only Floccus sync, not automatic upload from the source browser.

## Publish

Leave the source browser open. Backup reads the saved bookmark files without changing them. Chromium saves changes asynchronously, so give very recent edits a moment to land and avoid editing during the publish. If the saved tree changes after preview, apply stops and asks you to rerun. From Zsh:

```sh
dotbackup backup browser --only bookmarks
```

The picker lists supported installed Chromium browsers with initialized bookmark profiles. When consulting the cloud, it puts the last published browser/profile first. Safari and Firefox are not supported. The preview reads local data only; `--online` compares the current remote root without publishing. After checking it, run:

```sh
dotbackup backup browser --only bookmarks --apply
```

The apply run asks before replacing the cloud tree. `--browser helium/Default` selects a source without the picker but does not skip confirmation. Changing browser **or profile** fails with a red alert unless you explicitly pass `--force-browser`. An empty tree separately requires `--allow-empty`. Neither flag skips confirmation. The current cloud object records the last source inside its encrypted content. A local record of the last verified upload is used if the cloud object is missing.

## Share the bucket with Programming

Both workflows use the private `main-bucket-for-lifetime` bucket. [Programming](programming.md) uses `Programming/` through its existing rclone remote. Bookmarks writes only `Bookmarks/live/helium.xbel` through its own scoped key and keeps older versions of that same object. It never uses the Programming remote. They share storage usage and bucket-wide settings, not data paths. Do not run bucket-wide cleanup: it can remove versions needed by both workflows. Don't use the Programming key for bookmark operations or point `DOTFILES_B2_DEST` at `Bookmarks/`.

## Set up or recover credentials

The existing private B2 bucket uses one dedicated object, `Bookmarks/live/helium.xbel`. Keep only one publisher machine for this object. The local directory `~/Library/Application Support/dotfiles-bookmarks/` must be private; its `publisher.json` has mode `600` and fields `id`, `secret`, `bucketId`, and `passphrase`. Keep the encryption passphrase in your password manager. Never commit or include these files in the external-tools snapshot.

Create a B2 key restricted to the exact object-name prefix `Bookmarks/live/helium.xbel` in `main-bucket-for-lifetime`. The publisher needs only `listFiles`, `readFiles`, and `writeFiles`. It verifies those bounds before reading the cloud root. For Floccus use a **different** key, restricted to the same bucket and prefix, with only `listBuckets`, `listFiles`, and `readFiles`. Do not grant version-deletion or bucket-admin capabilities. Keep the bucket private and do not enable a bucket-wide cleanup rule.

On the publishing Mac, `floccus-reader.json` in the same private directory contains the reader key, endpoint, and shared passphrase. Transfer these through your password manager, not a shared file or chat.

On a receiving browser, install Floccus from the official store listed at [floccus.org](https://floccus.org/). Use v5.14 or newer. Manually configure its S3 account with the reader key, the B2 S3 endpoint, the endpoint's region, path-style URLs, `main-bucket-for-lifetime`, and file `Bookmarks/live/helium.xbel` (XBEL). Use the shared passphrase and select the **absolute bookmark root** in an empty receiving profile first: the file contains the Bar, Other, and Mobile roots, not just the bar. Choose **pull from server only** (called `slave` in Floccus). Do not use force sync or two-way mode: they can try to create a lock or upload and the reader key will reject that. Keep Floccus off the source profile unless you want it to receive into a separate profile. Credentials and profile selections must be configured on each receiver; never place Floccus credential exports in dotfiles.

## Recover

Use `dotbackup restore browser --only bookmarks --online` to inspect the latest recoverable version without changing Helium. To replace an existing profile’s bookmarks, [follow the confirmed restore procedure](browser.md#replace-helium-bookmarks). The command pins the latest version and stops if it changes before restore. The CLI does not select historical IDs; find older versions in Backblaze.

To review without modifying any profile:

```sh
dotbackup restore browser --only bookmarks --stage-bookmarks --apply
```

Confirm the prompt. The command saves private `bookmarks.xbel` and `bookmarks.html` without changing B2 or Helium. Remove the decrypted staging directory when finished. Helium’s HTML import may wrap the three original roots in imported folders; use its bookmark manager if you need to move reviewed entries to their native roots. Publish again only after reviewing the authoritative browser.

An interrupted publisher can leave `publish.lock` in the local config directory. Check that no publisher is running and inspect the newest B2 version before removing that empty directory and retrying.
