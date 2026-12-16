#!/usr/bin/env node
/**
 * Deterministic video renderer: serves the scene page, steps the timeline
 * frame by frame in headless Chromium (Playwright), encodes H.264/AAC MP4
 * with ffmpeg and muxes the synthesized audio mix.
 *
 * Usage:
 *   node video/render.mjs --step preview --layout landscape --times 3.5,12,26
 *   node video/render.mjs --step full [--layout landscape|portrait]
 *   node video/render.mjs --step cover
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { findChrome } from '../../e2e/lib/harness.mjs';
import { startStaticServer } from '../lib/static-server.mjs';
import { assetsDir, audioDir, promoDir, videoDir } from '../lib/paths.mjs';

const OUT_NAMES = { landscape: 'chromeJSRPC-promo-16x9', portrait: 'chromeJSRPC-promo-9x16' };
const COVER_NAMES = { landscape: 'cover-16x9.png', portrait: 'cover-9x16.png' };

function parseArgs(argv) {
  const opts = { step: 'full', layouts: ['landscape', 'portrait'], times: null, fps: null, mute: false, keepFrames: false };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--step') opts.step = argv[++i];
    else if (a === '--layout') opts.layouts = argv[++i].split(',');
    else if (a === '--times') opts.times = argv[++i].split(',').map(Number);
    else if (a === '--fps') opts.fps = Number(argv[++i]);
    else if (a === '--mute') opts.mute = true;
    else if (a === '--keep-frames') opts.keepFrames = true;
    else throw new Error(`unknown arg ${a}`);
  }
  return opts;
}

async function openStage(browser, baseUrl, layout, mode) {
  const dims = layout === 'portrait' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
  const page = await browser.newPage({ viewport: dims, deviceScaleFactor: 1 });
  await page.goto(`${baseUrl}/index.html?layout=${layout}&mode=${mode}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__promoReady === true || Boolean(window.__promoError)', null, {
    timeout: 15000,
  });
  const err = await page.evaluate(() => window.__promoError || null);
  if (err) throw new Error(`stage boot failed (${layout}/${mode}): ${err}`);
  return page;
}

async function renderPreview(browser, baseUrl, opts, log) {
  mkdirSync(join(videoDir, 'preview'), { recursive: true });
  for (const layout of opts.layouts) {
    const page = await openStage(browser, baseUrl, layout, 'video');
    const info = await page.evaluate(() => ({
      duration: window.__promo.duration,
      fps: window.__promo.fps,
      scenes: window.__promo.scenes || null,
    }));
    let times = opts.times;
    if (!times) {
      const timeline = await page.evaluate(() =>
        fetch(`/data/timeline-${document.querySelector('#stage').dataset.layout}.json`).then((r) => r.json()),
      );
      times = timeline.scenes.flatMap((s) => [
        Number((s.start + Math.min(2.6, (s.end - s.start) * 0.5)).toFixed(2)),
        Number((s.end - 0.6).toFixed(2)),
      ]);
    }
    for (const t of times) {
      if (t > info.duration) continue;
      await page.evaluate((time) => window.__promo.seek(time), t);
      const file = join(videoDir, 'preview', `${layout}-${String(t).replace('.', '_')}.png`);
      await page.screenshot({ path: file });
      log(`preview ${layout} t=${t}s -> ${file}`);
    }
    await page.close();
  }
}

async function renderCovers(browser, baseUrl, opts, log) {
  for (const layout of opts.layouts) {
    const page = await openStage(browser, baseUrl, layout, 'cover');
    await page.waitForTimeout(350);
    const file = join(videoDir, COVER_NAMES[layout]);
    await page.screenshot({ path: file });
    log(`cover ${layout} -> ${file}`);
    await page.close();
  }
}

async function renderFull(browser, baseUrl, opts, log) {
  for (const layout of opts.layouts) {
    const page = await openStage(browser, baseUrl, layout, 'video');
    const info = await page.evaluate(() => ({
      duration: window.__promo.duration,
      fps: window.__promo.fps,
    }));
    const fps = opts.fps || info.fps || 30;
    const totalFrames = Math.ceil(info.duration * fps);
    const framesDir = join(videoDir, `frames-${layout}`);
    rmSync(framesDir, { recursive: true, force: true });
    mkdirSync(framesDir, { recursive: true });
    log(`render ${layout}: duration=${info.duration.toFixed(2)}s fps=${fps} frames=${totalFrames}`);
    const started = Date.now();
    for (let i = 0; i < totalFrames; i += 1) {
      const t = i / fps;
      await page.evaluate((time) => window.__promo.seek(time), t);
      const name = `f_${String(i).padStart(5, '0')}.png`;
      await page.screenshot({ path: join(framesDir, name) });
      if (i % 150 === 0) {
        const el = ((Date.now() - started) / 1000).toFixed(1);
        log(`  ${layout} frame ${i}/${totalFrames} (${el}s elapsed)`);
      }
    }
    await page.close();

    const mixWav = join(audioDir, `mix-${layout}.wav`);
    const hasAudio = !opts.mute && existsSync(mixWav);
    if (!opts.mute && !hasAudio) {
      throw new Error(`missing audio mix ${mixWav}; run audio/build_audio.mjs first or pass --mute`);
    }
    const outFile = join(videoDir, `${OUT_NAMES[layout]}.mp4`);
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-framerate',
      String(fps),
      '-i',
      join(framesDir, 'f_%05d.png'),
    ];
    if (hasAudio) args.push('-i', mixWav);
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '17',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    );
    if (hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    args.push(outFile);
    const res = spawnSync('ffmpeg', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (res.status !== 0) throw new Error(`ffmpeg encode failed: ${res.stderr}`);
    if (!opts.keepFrames) rmSync(framesDir, { recursive: true, force: true });
    log(`VIDEO_OK ${layout} -> ${outFile}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  const log = (msg) => console.log(`[render] ${msg}`);
  mkdirSync(videoDir, { recursive: true });
  const server = await startStaticServer([
    { prefix: '/assets/', dir: assetsDir },
    { prefix: '/data/', dir: audioDir },
    { prefix: '/', dir: join(promoDir, 'video') },
  ]);
  const browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--hide-scrollbars', '--force-device-scale-factor=1', '--font-render-hinting=none'],
  });
  try {
    if (opts.step === 'preview') await renderPreview(browser, server.url, opts, log);
    else if (opts.step === 'cover') await renderCovers(browser, server.url, opts, log);
    else if (opts.step === 'full') await renderFull(browser, server.url, opts, log);
    else throw new Error(`unknown step ${opts.step}`);
    log('RENDER_OK');
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
