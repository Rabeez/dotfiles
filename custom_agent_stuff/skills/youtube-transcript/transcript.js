#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

const minute = 60_000;
const idPattern = /^[\w-]{11}$/;
const languagePattern = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;
const usage = 'Usage: transcript.js [--language en] [--quality auto|standard|high] [--task general|technical|precision] [--audio] <public YouTube video URL or ID>';

function originalAudioLanguage(info) {
  const originals = new Set(Object.keys(info.automatic_captions ?? {})
    .filter(key => key.endsWith('-orig')).map(key => key.split('-')[0].toLowerCase()));
  if (originals.size === 1) return [...originals][0];
  const tracks = new Set((info.formats ?? [])
    .filter(f => f.language && f.acodec && f.acodec !== 'none' && /\boriginal\b/i.test(f.format_note ?? ''))
    .map(f => f.language.split('-')[0].toLowerCase()));
  return tracks.size === 1 ? [...tracks][0] : undefined;
}

function modelPlan(info, language, quality, task) {
  const preamble = [info.title, ...(info.chapters ?? []).map(c => c.title), info.description?.slice(0, 2000)].join('\n');
  // A narrow signal, not a language guess or a substitute for the agent's task judgment.
  const technical = /\b(?:conference talk|graduate lecture|research seminar|keynote|symposium|Bayesian|eigenvalues?|differential equations?|distributed systems|compiler internals|cryptography|phylogen\w*|archaeolog\w*)\b/i.test(preamble);
  const high = quality === 'high' || (quality === 'auto' && (task !== 'general' || technical));
  const cache = join(homedir(), 'Library', 'Caches', 'youtube-transcript');
  const superwhisper = join(homedir(), 'Library', 'Application Support', 'superwhisper');
  const models = [];
  const append = (dir, file, name, english = false) => models.push({ path: join(dir, file), name, english });
  if (process.env.YOUTUBE_WHISPER_MODEL) {
    const path = process.env.YOUTUBE_WHISPER_MODEL;
    if (!isAbsolute(path) || !existsSync(path)) throw new Error('YOUTUBE_WHISPER_MODEL must point to an installed model by absolute path.');
    return { high, models: [{ path, name: 'custom model', english: /\.en(?:[-.]|$)/i.test(path) }] };
  }
  if (high) {
    append(cache, 'ggml-large-v3-turbo-q5_0.bin', 'Large v3 Turbo Q5');
    append(superwhisper, 'ggml-medium.bin', 'Medium');
  }
  if (language === 'en' && originalAudioLanguage(info) === 'en') append(cache, 'ggml-small.en.bin', 'Small.en', true);
  append(cache, 'ggml-small.bin', 'Small multilingual');
  append(superwhisper, 'ggml-small.bin', 'Small multilingual');
  return { high, models: models.filter(model => existsSync(model.path)) };
}

function videoId(input) {
  if (idPattern.test(input)) return input;
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error(usage);
  const parts = url.pathname.split('/').filter(Boolean);
  let id;
  if (url.hostname === 'youtu.be' && parts.length === 1) id = parts[0];
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else if (['shorts', 'live', 'embed'].includes(parts[0]) && parts.length === 2) id = parts[1];
  }
  if (!id || !idPattern.test(id)) throw new Error(usage);
  return id;
}

function rows(entries) {
  return entries.map(([ms, text]) => [ms, typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''])
    .filter(([ms, text]) => Number.isFinite(ms) && ms >= 0 && text)
    .sort(([a], [b]) => a - b);
}

function timestamp(ms) {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    language: { type: 'string', default: 'en' }, quality: { type: 'string', default: 'auto' },
    task: { type: 'string', default: 'general' }, audio: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  const language = values.language.toLowerCase();
  if (positionals.length !== 1 || !languagePattern.test(language) ||
      !['auto', 'standard', 'high'].includes(values.quality) ||
      !['general', 'technical', 'precision'].includes(values.task)) throw new Error(usage);
  const url = `https://www.youtube.com/watch?v=${videoId(positionals[0])}`;
  const systemTemp = realpathSync(tmpdir());
  const fromHome = relative(realpathSync(homedir()), systemTemp);
  if (!fromHome || (!isAbsolute(fromHome) && fromHome !== '..' && !fromHome.startsWith('../'))) {
    throw new Error('TMPDIR must resolve outside the home directory.');
  }
  const work = mkdtempSync(join(systemTemp, 'obsidian-test.'));
  try {
    const run = (bin, args, timeout) => {
      const result = spawnSync(bin, args, { cwd: work, encoding: 'utf8', timeout,
        maxBuffer: 48 * 1024 * 1024, env: { ...process.env, TMPDIR: work, DENO_DIR: join(work, 'deno') } });
      if (result.error) throw new Error(`${bin}: ${result.error.code ?? 'could not run'}`);
      if (result.status !== 0) {
        const summary = result.stderr.trim().split('\n').at(-1)?.replace(/https?:\/\/\S+/g, '[URL]');
        throw new Error(`${bin}: ${summary || result.signal || `exit ${result.status}`}`);
      }
      return result.stdout;
    };
    const download = (args, timeout) => run('yt-dlp', [
      '--ignore-config', '--no-cache-dir', '--no-playlist', '--no-progress',
      '--socket-timeout', '15', '--retries', '1', '--fragment-retries', '1', ...args, '--', url,
    ], timeout);
    const info = JSON.parse(download(['--dump-single-json', '--skip-download'], 2 * minute));
    if (info.availability && !['public', 'unlisted'].includes(info.availability)) throw new Error('Video is not publicly accessible.');
    if (info.is_live || info.live_status === 'is_upcoming') throw new Error('Wait for the public recording; live streams are not supported.');
    const { id, title, channel, duration, upload_date, chapters, description } = info;
    console.log(JSON.stringify({ id, url, title, channel, duration, upload_date, chapters, description }));
    const track = [
      ['manual captions', '--write-subs', info.subtitles, [language]],
      ['automatic captions', '--write-auto-subs', info.automatic_captions, [`${language}-orig`, language]],
    ].flatMap(([source, flag, tracks, names]) => names.map(requested => {
      const name = Object.keys(tracks ?? {}).find(key => key.toLowerCase() === requested);
      return { source, flag, name, formats: tracks?.[name] };
    })).find(({ formats }) => formats?.some(format => format.ext === 'json3'));
    let transcript = [];
    let source;
    if (track && !values.audio) {
      try {
        download(['--skip-download', track.flag, '--sub-langs', `^${track.name}$`,
          '--sub-format', 'json3', '-o', 'caption.%(ext)s'], 2 * minute);
        const { events } = JSON.parse(readFileSync(join(work, `caption.${track.name}.json3`), 'utf8'));
        transcript = rows(events.map(e => [e.tStartMs, e.segs?.map(s => s.utf8 ?? '').join('')]));
        if (transcript.length === 0) throw new Error('No timestamped caption text');
        source = track.source;
      } catch (error) {
        console.error(`Caption fetch failed (${error.message}); trying on-device transcription.`);
      }
    } else if (!values.audio) {
      console.error(`No matching YouTube caption track for ${language}; trying on-device transcription.`);
    }
    if (!transcript.length) {
      const { high, models } = modelPlan(info, language.split('-')[0], values.quality, values.task);
      if (!models.length) throw new Error('Local Whisper model missing; see the YouTube Transcript setup instructions.');
      if (!(duration > 0 && duration <= 4 * 3600)) throw new Error('Audio fallback requires a recording of known duration, up to 4 hours.');
      run('whisper-cli', ['--help'], minute);
      // Lowest bitrate alone can select a foreign-language dub. Prefer the requested language.
      const baseLanguage = language.split('-')[0];
      download(['--abort-on-unavailable-fragments', '--max-filesize', '128M',
        '-f', `bestaudio[language^=${baseLanguage}]/bestaudio`, '-S', 'abr:64',
        '-o', 'audio.%(ext)s'], 15 * minute);
      const audio = readdirSync(work).find(name => /^audio\.[a-z0-9]+$/i.test(name) && !name.endsWith('.part'));
      if (!audio) throw new Error('Audio unavailable or larger than 128 MB.');
      run('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', audio, '-vn',
        '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', 'speech.wav'], 5 * minute);
      let failure;
      for (const model of models) {
        try {
          if (model.english && baseLanguage !== 'en') throw new Error('The installed English-only model cannot handle this language.');
          console.error(`Transcribing on-device with ${model.name} (${high ? 'high' : 'standard'} quality requested).`);
          run('whisper-cli', ['-m', model.path, '-f', 'speech.wav', '-l', model.english ? 'en' : 'auto', '-oj', '-of', 'speech'], 45 * minute);
          const result = JSON.parse(readFileSync(join(work, 'speech.json'), 'utf8'));
          const detected = result.result?.language;
          if (detected !== baseLanguage) {
            throw new Error(`Whisper detected ${detected || 'an unknown language'}, not requested ${language}; no translation was performed.`);
          }
          transcript = rows(result.transcription.map(s => [s.offsets.from, s.text]));
          if (!transcript.length) throw new Error('No timestamped speech found.');
          source = `local Whisper transcription (machine-generated; not YouTube captions); model: ${model.name}`;
          break;
        } catch (error) {
          failure = error;
          console.error(`${model.name}: ${error.message}`);
        }
      }
      if (!transcript.length) throw failure;
    }
    if (!transcript.length) throw new Error('No timestamped speech found.');
    console.log(`Source: ${source}; requested language: ${language}`);
    for (const [ms, text] of transcript) console.log(`[${timestamp(ms)}] ${text}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(`Transcript unavailable: ${error.message}`);
  process.exitCode = 1;
}
