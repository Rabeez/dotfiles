# YouTube Transcript

Pi uses this [skill](SKILL.md) for timestamped speech from public YouTube recordings. It uses YouTube captions when available and automatically switches to local Whisper transcription if they are blocked or missing. There is no MCP, API key, cloud transcription, or per-video setup. The helper cleans up its temporary audio after the run.

## Set up on another Mac

The external-tools Homebrew restore installs the video tools. For a standalone setup, install them with `brew install yt-dlp deno ffmpeg whisper.cpp`. The helper also needs Node 22 or newer on Pi's PATH.

The audio fallback can reuse an existing Superwhisper `ggml-small.bin` (multilingual) and `ggml-medium.bin`. Install Small multilingual if it isn't already available, Small.en for general English recordings, and quantized Large v3 Turbo for technical and precision work. These models are free and run locally. Download from the [whisper.cpp model repository](https://huggingface.co/ggerganov/whisper.cpp) once, not during a video job:

```sh
model_dir="$HOME/Library/Caches/youtube-transcript"
mkdir -p "$model_dir" || exit 1
# Skip any model already installed or backed by Superwhisper as described above.
for model in ggml-small.bin ggml-small.en.bin ggml-large-v3-turbo-q5_0.bin; do
  [ -s "$model_dir/$model" ] && continue
  curl -fL --retry 2 "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$model" \
    -o "$model_dir/$model.part" || exit 1
  mv "$model_dir/$model.part" "$model_dir/$model" || exit 1
done
```

Captions are tried first at either tier. Standard selects Small.en only for requested English with positive original-language metadata; unknown and other languages use multilingual Small. High prefers Large v3 Turbo, then an installed Medium, then Small. Use `--task technical` or `--task precision` for a higher tier even when the metadata is generic. The output names the model actually used.

You can also set `YOUTUBE_WHISPER_MODEL` to the absolute path of an installed multilingual Whisper GGML model. No model, media, or app settings need to be backed up. Use the skill command with `--audio` and a short public recording to verify fallback setup; expect a `Source: local Whisper transcription` line and timestamped speech. The fallback is for recordings up to four hours, not for private, inaccessible, or still-live videos. It transcribes speech, not visuals, and does not translate.

This skill originated from Mario Zechner's [Pi skill](https://github.com/badlogic/pi-skills/tree/90bb51cae36515a648515b633a81c0c6efc8c74d/youtube-transcript), vendored under [MIT](LICENSE). The current helper replaces the original npm caption scraper.
