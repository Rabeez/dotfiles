# Ingest a YouTube source

In Pi, try: “Ingest this documentary into Obsidian Main. Pull out the useful ideas and propose note changes; don't write yet: <YouTube URL>.” Expect a digest of what the video teaches and a short list of existing notes worth extending. Each note that uses the video gets a single link to it under `## References`, without timestamps. Ask Pi to follow up on sources in the creator's description if useful, and to apply the changes you want to keep. See [the skill](SKILL.md) for the vault rules.

## Set up on another Mac

Start with the normal [Pi setup](../../../.pi/agent/README.md#install-and-sign-in) and confirm the `obsidian-main` skill and live vault are in place. From the dotfiles root, with Node/npm and `uvx` on Pi's `PATH`:

```sh
npm ci --prefix custom_agent_stuff/skills/youtube-transcript --ignore-scripts
mkdir -p "$HOME/.agents/skills"
for name in youtube-transcript knowledge-ingestion; do
  ln -s "$PWD/custom_agent_stuff/skills/$name" "$HOME/.agents/skills/$name"
done
pi mcp list
```

Leave an existing correct symlink in place. The [Pi MCP config](../../../.pi/agent/mcp.json) starts the pinned YouTube server locally through `uvx` (Python 3.13); the first start may need to download dependencies. Use `/reload` in a running Pi session. The native skill is enough for captions; the YouTube MCP adds metadata and bounded transcript windows. The existing Obsidian MCP handles guarded writes. Don't test setup by writing a live note: start with a read-only proposal.

If captions are blocked or unavailable, try the other retrieval tool or supply a transcript. Cloud audio transcription is disabled in this setup. Captions alone don't verify visuals, and an absent chapter list does not prove the video has no chapters.
