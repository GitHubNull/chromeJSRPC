#!/usr/bin/env node
/**
 * Builds promo timelines + audio mixes from generated voiceover clips.
 *
 * Inputs:  tmp/promo/audio/vo/<layout>/<scene>_<i>.(mp3|wav|m4a)
 * Outputs: tmp/promo/audio/timeline-<layout>.json
 *          tmp/promo/audio/<layout>.srt
 *          tmp/promo/audio/mix-<layout>.wav (+ .mp3)  [when audio files exist]
 *
 * Usage: node audio/build_audio.mjs [--layout landscape|portrait] [--estimate]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCRIPTS, voFileName } from './script.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const tmpDir = join(repoRoot, 'tmp', 'promo');
const audioDir = join(tmpDir, 'audio');
const voRoot = join(audioDir, 'vo');

const GAP_BETWEEN_LINES = 0.36;
const SCENE_TAIL = 0.85;
const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.ogg'];

function parseArgs(argv) {
  const opts = { layouts: [], estimate: false };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--layout') opts.layouts.push(argv[++i]);
    else if (argv[i] === '--estimate') opts.estimate = true;
    else throw new Error(`unknown arg ${argv[i]}`);
  }
  if (opts.layouts.length === 0) opts.layouts = Object.keys(SCRIPTS);
  return opts;
}

function findVoFile(layout, sceneId, index) {
  const base = join(voRoot, layout, voFileName(sceneId, index));
  for (const ext of AUDIO_EXTENSIONS) {
    if (existsSync(base + ext)) return base + ext;
  }
  return null;
}

function probeDuration(file) {
  const res = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { encoding: 'utf8' },
  );
  if (res.status !== 0) throw new Error(`ffprobe failed for ${file}: ${res.stderr}`);
  return Number(res.stdout.trim());
}

function estimateDuration(text) {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z]+/g) || []).length;
  const digits = (text.match(/\d+/g) || []).length;
  const pauses = (text.match(/[，。；：、！？,.;:!?]/g) || []).length;
  return Math.max(1.2, cjk * 0.215 + latin * 0.34 + digits * 0.3 + pauses * 0.14);
}

function buildTimeline(script, opts) {
  const layout = script.id;
  const scenes = [];
  const cues = [];
  let cursor = 0.6;
  let missingAudio = 0;

  script.scenes.forEach((scene, sceneIdx) => {
    const lead = sceneIdx === 0 ? 0.6 : 0.45;
    const start = Math.max(cursor + lead, sceneIdx === 0 ? 0.6 : cursor + 0.45);
    cursor = start;
    const lines = [];
    scene.vo.forEach((text, lineIdx) => {
      const file = findVoFile(layout, scene.id, lineIdx);
      let dur;
      if (file && !opts.estimate) {
        dur = probeDuration(file);
      } else {
        dur = estimateDuration(text);
        if (!file) missingAudio += 1;
      }
      const line = {
        text,
        start: Number(cursor.toFixed(3)),
        end: Number((cursor + dur).toFixed(3)),
        audio: file ? `vo/${layout}/${voFileName(scene.id, lineIdx)}${file.slice(file.lastIndexOf('.'))}` : null,
      };
      lines.push(line);
      cues.push({ text, start: line.start, end: line.end });
      cursor = line.end + GAP_BETWEEN_LINES;
    });
    const end = Number((cursor - GAP_BETWEEN_LINES + SCENE_TAIL).toFixed(3));
    scenes.push({ id: scene.id, start: Number(start.toFixed(3)), end, lines });
    cursor = end;
  });

  const duration = Number((cursor + 0.35).toFixed(3));
  return {
    timeline: {
      layout,
      width: script.width,
      height: script.height,
      fps: script.fps,
      duration,
      scenes,
      cues,
    },
    missingAudio,
  };
}

function srtTime(sec) {
  const ms = Math.round(sec * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  const milli = String(ms % 1000).padStart(3, '0');
  return `${h}:${m}:${s},${milli}`;
}

function buildSrt(timeline) {
  return timeline.cues
    .map((cue, idx) => `${idx + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`)
    .join('\n');
}

function runFfmpeg(args, label) {
  const res = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`ffmpeg ${label} failed (exit=${res.status}): ${res.stderr}`);
  }
  return res;
}

function mixAudio(timeline, layout) {
  const bgmPath = join(audioDir, `bgm-${layout}.wav`);
  const timelinePath = join(audioDir, `timeline-${layout}.json`);
  const bgmRun = spawnSync('node', [join(__dirname, 'bgm.mjs'), '--timeline', timelinePath, '--out', bgmPath], {
    encoding: 'utf8',
  });
  if (bgmRun.status !== 0) throw new Error(`bgm synth failed: ${bgmRun.stderr}`);

  const clips = [];
  for (const scene of timeline.scenes) {
    for (const line of scene.lines) {
      if (!line.audio) throw new Error(`missing audio clip for ${layout}/${scene.id}`);
      clips.push({ file: join(audioDir, line.audio), start: line.start });
    }
  }

  const inputs = [];
  const filters = [];
  clips.forEach((clip, idx) => {
    inputs.push('-i', clip.file);
    const delayMs = Math.round(clip.start * 1000);
    filters.push(
      `[${idx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `adelay=${delayMs}|${delayMs}[v${idx}]`,
    );
  });
  const bgmIndex = clips.length;
  inputs.push('-i', bgmPath);
  const mixInputs = clips.map((_, idx) => `[v${idx}]`).join('');
  // NOTE: loudnorm inside an upstream amix shortens its timestamps (~3s latency),
  // so loudness normalization happens only once at the very end of the graph.
  filters.push(
    `${mixInputs}amix=inputs=${clips.length}:normalize=0,` +
      `apad=whole_dur=${timeline.duration},atrim=0:${timeline.duration}[voice]`,
  );
  filters.push(`[${bgmIndex}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.62[bgm]`);
  filters.push(
    `[voice][bgm]amix=inputs=2:duration=longest:normalize=0,` +
      `alimiter=limit=0.97,loudnorm=I=-15:TP=-1.5:LRA=11[out]`,
  );

  const mixWav = join(audioDir, `mix-${layout}.wav`);
  runFfmpeg(
    [
      ...inputs,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[out]',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-c:a',
      'pcm_s16le',
      mixWav,
    ],
    `mix ${layout}`,
  );
  const mixMp3 = join(audioDir, `mix-${layout}.mp3`);
  runFfmpeg(['-i', mixWav, '-c:a', 'libmp3lame', '-b:a', '192k', mixMp3], `mp3 ${layout}`);
  return { mixWav, mixMp3 };
}

function main() {
  const opts = parseArgs(process.argv);
  mkdirSync(audioDir, { recursive: true });
  for (const layout of opts.layouts) {
    const script = SCRIPTS[layout];
    if (!script) throw new Error(`unknown layout ${layout}`);
    const { timeline, missingAudio } = buildTimeline(script, opts);
    const timelinePath = join(audioDir, `timeline-${layout}.json`);
    writeFileSync(timelinePath, JSON.stringify(timeline, null, 2));
    writeFileSync(join(audioDir, `${layout}.srt`), buildSrt(timeline));
    console.log(
      `timeline ${layout}: ${timeline.duration.toFixed(1)}s, ${timeline.scenes.length} scenes, ` +
        `${timeline.cues.length} cues` +
        (missingAudio ? ` (estimated ${missingAudio} lines without audio)` : ''),
    );
    if (!opts.estimate && missingAudio === 0) {
      const { mixWav } = mixAudio(timeline, layout);
      console.log(`AUDIO_OK ${layout} -> ${mixWav}`);
    } else {
      console.log('skip audio mix (estimate mode or missing voice clips)');
    }
  }
}

main();
