# Ingest a YouTube source

In Pi, try: “Ingest this documentary into Obsidian Main. Pull out the useful ideas and propose note changes; don't write yet: <YouTube URL>.” Expect a digest of what the video teaches and a short list of existing notes worth extending. Each note that uses the video gets a single link to it under `## References`, without timestamps. Ask Pi to follow up on sources in the creator's description if useful, and to apply the changes you want to keep. See [the skill](SKILL.md) for the vault rules.

## Set up on another Mac

Start with the normal [Pi setup](../../../docs/maintenance.md#install-and-sign-in-to-pi) and confirm the `obsidian-main` skill and live vault are in place. Set up the [local transcript helper](../youtube-transcript/README.md), including its on-device Whisper fallback. From the dotfiles root:

```sh
mkdir -p "$HOME/.agents/skills"
for name in youtube-transcript knowledge-ingestion; do
  ln -s "$PWD/custom_agent_stuff/skills/$name" "$HOME/.agents/skills/$name"
done
```

Leave existing correct symlinks in place. Use `/reload` in a running Pi session if it has already loaded the old skill. Start with a read-only proposal; the Obsidian MCP still handles guarded writes.

The helper switches from captions to local audio transcription without asking. If a video cannot be retrieved at all, the agent continues with relevant creator-published material when available and reports what it could not cover. Neither captions nor speech recognition verify visuals.
