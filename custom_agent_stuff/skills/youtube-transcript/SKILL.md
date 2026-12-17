---
name: youtube-transcript
description: Retrieve timestamped speech and metadata from public YouTube recordings. Use for summarization and source research, including Obsidian ingestion. Automatically transcribes on-device when YouTube captions are missing or blocked.
---

# YouTube Transcript

Run the local helper instead of YouTube MCP. It returns one JSON metadata line (including the public description and chapters if available), a `Source:` line, and `[HH:MM:SS]` speech rows. The helper tries manual then automatic track selection and uses audio-only local Whisper if the selected track cannot be retrieved. It does not use cookies, proxies, cloud transcription, or npm dependencies.

For agent work, create a private system-temp workspace and run this once per video. Substitute the public URL and use the requested `--language` (default `en`, not a translation request). Give the command time to finish; local transcription can take several minutes on long recordings.

Choose the task before fetching based on the user's goal and what the note actually needs, not just the broad topic label:

- `--task general` (default): summaries, straightforward explanations, and discovery or triage. The helper uses video title, chapters, and description to escalate visibly specialized recordings in `--quality auto`.
- `--task technical`: specialized jargon, unusual proper names, domain-specific terminology, or dense technical arguments that could change the note.
- `--task precision`: exact distinctions, historical or technical attributions, or important numbers and terms. A higher-quality pass is still not proof of an exact quote or figure; verify consequential wording against the recording or a primary source.

The last two prefer Large v3 Turbo when audio transcription is needed. For the standard pass, use Small.en only if YouTube metadata identifies English as the original language and English is requested; use multilingual Small otherwise. `--quality standard` or `--quality high` overrides the automatic tier without bypassing usable captions. If captions or a Small result visibly garble or omit important content, rerun once with `--audio --quality high` and inspect the affected passage. If a high-tier result is still unclear, narrow or omit the claim rather than repeatedly rerunning. Keep the actual model/provenance printed by the helper. Pass only the task category, never private note text or a glossary to the command.

```bash
umask 077
scratch=$(mktemp -d "${TMPDIR:-/tmp}/obsidian-test.XXXXXX") || exit 1
scratch=$(cd "$scratch" && pwd -P) || exit 1
case "$scratch" in "$HOME"|"$HOME"/*) exit 1 ;; esac
printf 'Transcript workspace: %s\n' "$scratch"
TMPDIR="$scratch" node "${HOME}/.agents/skills/youtube-transcript/transcript.js" \
  --language en --task general 'https://www.youtube.com/watch?v=VIDEO_ID' > "$scratch/transcript.txt"
```

Check exit status, provenance, and the actual speech rows. Read long results in bounded pages rather than asking a tool to print the whole file. Reuse the file, then remove that exact workspace. Never put it in the vault. If the helper exits nonzero, any metadata already written is not transcript evidence. Continue with creator-published source material where available; don't invent missing coverage. See the [setup guide](README.md) if a local dependency is missing.
