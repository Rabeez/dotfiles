# YouTube Transcript

Fetch timestamped captions without an MCP server. This is Mario Zechner's [upstream Pi skill](https://github.com/badlogic/pi-skills/tree/90bb51cae36515a648515b633a81c0c6efc8c74d/youtube-transcript), vendored under [MIT](LICENSE) with a local npm lockfile and a timestamp fix: the locked dependency returns offsets in seconds, not milliseconds. It requires Node and captions available to its retrieval backend. No API key is needed.

From this directory:

```sh
npm ci --ignore-scripts
./transcript.js EBw7gsDPAYQ
```

Check that it exits successfully and prints timestamped caption lines; an empty result is not coverage. See [SKILL.md](SKILL.md) for inputs and [knowledge ingestion](../knowledge-ingestion/README.md) for using captions with the vault.
