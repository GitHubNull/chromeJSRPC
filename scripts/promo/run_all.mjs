#!/usr/bin/env node
/**
 * One-shot promo pipeline:
 *   1. capture  real-stack screenshots + SDK outputs      -> tmp/promo/assets
 *   2. audio    timelines, BGM synth, VO mix (libtv TTS)   -> tmp/promo/audio
 *   3. video    covers + 16:9 and 9:16 MP4 renders        -> tmp/promo/video
 *   4. article  Markdown + self-contained HTML            -> tmp/promo/article
 *   5. cards    Douyin 3:4 image-text cards + caption     -> tmp/promo/cards
 *
 * Usage: node run_all.mjs [--skip-capture] [--with-tts] [--skip-video]
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');

function parseArgs(argv) {
  const opts = { skipCapture: false, withTts: false, skipVideo: false };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--skip-capture') opts.skipCapture = true;
    else if (argv[i] === '--with-tts') opts.withTts = true;
    else if (argv[i] === '--skip-video') opts.skipVideo = true;
    else throw new Error(`unknown arg ${argv[i]}`);
  }
  return opts;
}

function step(title, args) {
  console.log(`\n=== ${title} ===`);
  const res = spawnSync('node', args, { cwd: __dirname, stdio: 'inherit' });
  if (res.status !== 0) throw new Error(`step failed (exit=${res.status}): ${args.join(' ')}`);
}

function main() {
  const opts = parseArgs(process.argv);
  if (!opts.skipCapture) {
    step('capture: real stack screenshots + SDK demo', ['capture/capture.mjs']);
  } else if (!existsSync(join(repoRoot, 'tmp/promo/assets/manifest.json'))) {
    throw new Error('missing tmp/promo/assets/manifest.json; run capture first');
  }
  if (opts.withTts) {
    step('audio: synthesize voiceover via libtv', ['audio/tts_libtv.mjs']);
  }
  step('audio: timelines + BGM + mix', ['audio/build_audio.mjs']);
  if (!opts.skipVideo) {
    step('video: covers', ['video/render.mjs', '--step', 'cover']);
    step('video: full renders (16:9 + 9:16)', ['video/render.mjs', '--step', 'full']);
  }
  step('article: markdown + html', ['article/build_article.mjs']);
  step('cards: douyin 3:4 cards + caption', ['cards/build_cards.mjs']);
  console.log('\nPROMO_OK');
  console.log('artifacts:');
  console.log('  tmp/promo/video/chromeJSRPC-promo-16x9.mp4');
  console.log('  tmp/promo/video/chromeJSRPC-promo-9x16.mp4');
  console.log('  tmp/promo/video/cover-16x9.png / cover-9x16.png');
  console.log('  tmp/promo/article/article.html + article.md + assets/');
  console.log('  tmp/promo/cards/card-01.png … card-07.png + caption.txt');
}

main();
