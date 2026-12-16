#!/usr/bin/env node
/**
 * Synthesizes all voiceover lines through LibTV (libtv CLI audio nodes).
 *
 * Model:  Minimax-speech-2.8-hd  (scene Text-to-Speech)
 * Voice:  Chinese (Mandarin)_News_Anchor — news-anchor delivery:
 *         steady, crisp, reliable (kept per user confirmation).
 *
 * Workdir: tmp/promo/tts (libtv canvas "chromeJSRPC 宣传片旁白").
 * Outputs: tmp/promo/audio/vo/<layout>/<scene>_<i>.mp3 + vo-manifest.json
 *
 * Usage: node audio/tts_libtv.mjs [--force] [--layout landscape|portrait]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCRIPTS, voFileName } from './script.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const tmpPromo = join(repoRoot, 'tmp', 'promo');
const ttsDir = join(tmpPromo, 'tts');
const voRoot = join(tmpPromo, 'audio', 'vo');
const manifestPath = join(voRoot, 'vo-manifest.json');

const MODEL = 'Minimax-speech-2.8-hd';
const SCENE = 'Text-to-Speech';
const VOICE = 'Chinese (Mandarin)_News_Anchor';
const SPEED = '1';

function parseArgs(argv) {
  const opts = { force: false, layouts: Object.keys(SCRIPTS) };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--force') opts.force = true;
    else if (argv[i] === '--layout') opts.layouts = [argv[++i]];
    else throw new Error(`unknown arg ${argv[i]}`);
  }
  return opts;
}

function runLibtv(args) {
  const res = spawnSync('libtv', args, { cwd: ttsDir, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`libtv ${args.slice(0, 3).join(' ')} failed (exit=${res.status}):\n${res.stderr}\n${res.stdout}`);
  }
  return res.stdout.trim();
}

function parseLastJson(stdout) {
  const objects = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (let i = 0; i < stdout.length; i += 1) {
    const ch = stdout[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        try {
          objects.push(JSON.parse(stdout.slice(start, i + 1)));
        } catch {
          /* ignore non-JSON braces in logs */
        }
        start = -1;
      }
    }
  }
  if (objects.length === 0) throw new Error(`no JSON object in libtv output:\n${stdout}`);
  return objects[objects.length - 1];
}

function listNodes() {
  const out = runLibtv(['node', 'list']);
  const data = JSON.parse(out);
  const nodes = data.nodes || data.data?.nodes || [];
  return new Set(nodes.map((n) => n.name || n.data?.name).filter(Boolean));
}

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error(`downloaded audio too small (${buf.length} bytes): ${url}`);
  writeFileSync(dest, buf);
}

async function main() {
  const opts = parseArgs(process.argv);
  mkdirSync(ttsDir, { recursive: true });
  mkdirSync(voRoot, { recursive: true });
  if (!existsSync(join(ttsDir, '.libtv', 'project.json'))) {
    throw new Error('tmp/promo/tts 未绑定 libtv 画布，请先 libtv project create/use');
  }
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
  const existingNames = listNodes();

  for (const layout of opts.layouts) {
    const script = SCRIPTS[layout];
    mkdirSync(join(voRoot, layout), { recursive: true });
    for (const scene of script.scenes) {
      for (let i = 0; i < scene.vo.length; i += 1) {
        const text = scene.vo[i];
        const name = `vo-${layout}-${voFileName(scene.id, i)}`;
        const fileName = `${voFileName(scene.id, i)}.mp3`;
        const dest = join(voRoot, layout, fileName);
        const hash = createHash('sha1').update(`${MODEL}|${VOICE}|${SPEED}|${text}`).digest('hex');
        const prev = manifest[`${layout}/${voFileName(scene.id, i)}`];
        if (!opts.force && existsSync(dest) && prev && prev.hash === hash) {
          console.log(`[tts] cached ${layout}/${fileName}`);
          continue;
        }
        const common = [
          '--prompt',
          text,
          '--set',
          `model=${MODEL}`,
          '--set',
          `scene=${SCENE}`,
          '--set',
          `voiceCard=${VOICE}`,
          '--set',
          `speed=${SPEED}`,
          '--set',
          'language=zh',
          '--set',
          'expression=自然',
          '--run',
        ];
        const started = Date.now();
        let stdout;
        if (existingNames.has(name)) {
          stdout = runLibtv(['node', name, ...common]);
        } else {
          stdout = runLibtv(['node', 'create', name, '-t', 'audio', ...common]);
          existingNames.add(name);
        }
        const json = parseLastJson(stdout);
        const url = json.data?.url?.[0];
        if (!url) throw new Error(`no audio url for ${name}: ${stdout.slice(-600)}`);
        await download(url, dest);
        const dur = json.data?.resourceMeta?.items?.[0]?.durationSec ?? null;
        manifest[`${layout}/${voFileName(scene.id, i)}`] = {
          hash,
          text,
          name,
          url,
          durationSec: dur,
          file: `vo/${layout}/${fileName}`,
        };
        writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
        const secs = ((Date.now() - started) / 1000).toFixed(1);
        console.log(`[tts] ${layout}/${fileName} ${dur ? `${dur.toFixed(2)}s` : '?'} (${secs}s gen) ok`);
      }
    }
  }
  console.log('TTS_OK');
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
