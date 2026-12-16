# Publish local bookmarks to Backblaze

Use the bookmark manager in your source browser to move and delete bookmarks. The next successful publish replaces the **whole** cloud root; it never merges cloud entries into the source. Older versions remain in B2. This is a manual publish followed by automatic, receive-only Floccus sync, not automatic upload from the source browser.

## Publish

Leave the source browser open. Backup reads the saved bookmark files without changing them. Chromium saves changes asynchronously, so give very recent edits a moment to land and avoid editing during the publish. If the saved tree changes after preview, apply stops and asks you to rerun. From Zsh:

```sh
backup bookmarks
```

The picker lists supported installed Chromium browsers with initialized bookmark profiles. It puts the last successfully published browser/profile first. Safari and Firefox are not supported. The preview does not upload. After checking it, run:

```sh
backup bookmarks --apply
```

The apply run asks before replacing the cloud tree. `--browser helium/Default` selects a source without the picker but does not skip confirmation. Changing browser **or profile** fails with a red alert unless you explicitly pass `--force-browser`. An empty tree separately requires `--allow-empty`. Neither flag skips confirmation. The current cloud object records the last source inside its encrypted content. A local record of the last verified upload is used if the cloud object is missing.

## Share the bucket with Programming

Both workflows use the private `main-bucket-for-lifetime` bucket. [Programming](../programming_data/README.md) uses `Programming/` through its existing rclone remote. Bookmarks writes only `Bookmarks/live/helium.xbel` through its own scoped key and keeps older versions of that same object. It never uses the Programming remote. They share storage usage and bucket-wide settings, not data paths. Do not run bucket-wide cleanup: it can remove versions needed by both workflows. The existing Programming key is broader; don't use it for bookmark operations or point `DOTFILES_B2_DEST` at `Bookmarks/`.

## Set up or recover credentials

[External-tools restore](../external_tools/README.md) installs the Homebrew dependencies: `node`, `gum`, and `libxslt` (for recovery). No fnm activation or npm install is needed for these commands. The existing private B2 bucket uses one dedicated object, `Bookmarks/live/helium.xbel`. Keep only one publisher machine for this object. The local directory `~/Library/Application Support/dotfiles-bookmarks/` must be private; its `publisher.json` has mode `600` and fields `id`, `secret`, `bucketId`, and `passphrase`. Keep the encryption passphrase in your password manager. Never commit or include these files in the external-tools snapshot.

Create a B2 key restricted to the exact object-name prefix `Bookmarks/live/helium.xbel` in `main-bucket-for-lifetime`. The publisher needs only `listFiles`, `readFiles`, and `writeFiles`. It verifies those bounds before reading the cloud root. For Floccus use a **different** key, restricted to the same bucket and prefix, with only `listBuckets`, `listFiles`, and `readFiles`. Do not grant version-deletion or bucket-admin capabilities. Keep the bucket private and do not enable a bucket-wide cleanup rule.

On the publishing Mac, `floccus-reader.json` in the same private directory contains the reader key, endpoint, and shared passphrase. Transfer these through your password manager, not a shared file or chat.

On a receiving browser, install Floccus from the official store listed at [floccus.org](https://floccus.org/). Use v5.14 or newer. Manually configure its S3 account with the reader key, the B2 S3 endpoint, the endpoint's region, path-style URLs, `main-bucket-for-lifetime`, and file `Bookmarks/live/helium.xbel` (XBEL). Use the shared passphrase and select the **absolute bookmark root** in an empty receiving profile first: the file contains the Bar, Other, and Mobile roots, not just the bar. Choose **pull from server only** (called `slave` in Floccus). Do not use force sync or two-way mode: they can try to create a lock or upload and the reader key will reject that. Keep Floccus off the source profile unless you want it to receive into a separate profile. Credentials and profile selections must be configured on each receiver; never place Floccus credential exports in dotfiles.

## Recover

List recent B2 versions, then preview the chosen version by ID (find older IDs in Backblaze if needed):

```sh
restore bookmarks
restore bookmarks --version VERSION_ID
```

After checking the source and bookmark count, stage a private recovery copy:

```sh
restore bookmarks --version VERSION_ID --apply
```

Confirm the prompt. The command prints a private directory containing `bookmarks.xbel` and `bookmarks.html`. It changes neither B2 nor any browser profile. The files are decrypted; remove the staging directory after recovery. Import the HTML into a disposable browser profile first. HTML import may wrap the original roots in imported folders; use the browser manager to move the reviewed contents into the native Bar, Other, or Mobile folder before replacing any source data. Publish again from the authoritative browser only after reviewing the recovered tree. Uploading an old version directly over live is not a restore of the local source.

An interrupted publisher can leave `publish.lock` in the local config directory. Check that no publisher is running and inspect the newest B2 version before removing that empty directory and retrying.

## Verify locally

From the repo root:

```sh
"$(brew --prefix node)/bin/node" --test scripts/tests/bookmarks.test.mjs
```
