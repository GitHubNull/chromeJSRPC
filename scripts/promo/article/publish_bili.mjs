#!/usr/bin/env node
/**
 * Prepares and publishes the promo article to Bilibili 专栏:
 *   1. converts article.md into B站-allowed HTML (p/strong/span/br/
 *      blockquote/ul/ol/li/a + <figure> placeholders)
 *   2. renders fenced code blocks, markdown tables and arch.svg as PNG
 *      (B站 editor drops <pre>/<code>/<table>/<hr>)
 *   3. uploads every image via `bili article image`, fills the figure snippets
 *   4. creates the draft and publishes it (`bili article draft/publish/watch`)
 *
 * Usage:
 *   node article/publish_bili.mjs --prepare      # build assets + body.template.html
 *   node article/publish_bili.mjs --publish      # upload images + draft + publish
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { findChrome } from '../../e2e/lib/harness.mjs';
import { articleDir, promoDir, tmpPromo } from '../lib/paths.mjs';

const srcDir = join(promoDir, 'article');
const outDir = join(tmpPromo, 'bili', 'article');
const assetsOut = join(outDir, 'assets');
const metaFile = join(outDir, 'assets.json');
const templateFile = join(outDir, 'body.template.html');
const bodyFile = join(outDir, 'body.html');
const resultFile = join(outDir, 'publish-result.json');

const ARTICLE_TITLE = '把网页里的加密函数变成 API：chromeJSRPC 完整上手指南';
const ARTICLE_CATEGORY = 34; // 科技 → 学习
const COVER_SRC = join(tmpPromo, 'video', 'cover-16x9.png');

function parseArgs(argv) {
  return { prepare: argv.includes('--prepare'), publish: argv.includes('--publish') };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inlineMd(text) {
  let s = escapeHtml(text);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/`([^`]+)`/g, '<span>$1</span>');
  return s;
}

function parseMarkdown(md) {
  const lines = md.split('\n');
  const blocks = [];
  let i = lines[0].startsWith('# ') ? 1 : 0;
  let codeN = 0;
  let tableN = 0;
  let imgN = 0;
  const assets = [];
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    if (/^```/.test(line)) {
      const buf = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i += 1; }
      i += 1;
      codeN += 1;
      const key = `code-${codeN}`;
      assets.push({ key, kind: 'code', text: buf.join('\n'), file: null, caption: '' });
      blocks.push({ type: 'asset', key });
      continue;
    }
    if (/^\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) { rows.push(lines[i]); i += 1; }
      tableN += 1;
      const key = `table-${tableN}`;
      const cells = rows
        .filter((r) => !/^\|[\s:|-]+\|$/.test(r))
        .map((r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()));
      assets.push({ key, kind: 'table', rows: cells, file: null, caption: '' });
      blocks.push({ type: 'asset', key });
      continue;
    }
    const img = line.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
    if (img) {
      imgN += 1;
      const key = `img-${imgN}`;
      const src = join(articleDir, img[2].replace(/^assets\//, 'assets/'));
      assets.push({ key, kind: 'image', file: src, caption: img[1], svg: img[2].endsWith('.svg') });
      blocks.push({ type: 'asset', key });
      i += 1;
      continue;
    }
    const h = line.match(/^(#{2,4})\s+(.+)$/);
    if (h) {
      blocks.push({ type: 'html', html: `<p><strong>${inlineMd(h[2].trim())}</strong></p>` });
      i += 1;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i += 1; }
      blocks.push({ type: 'html', html: `<blockquote><p>${inlineMd(buf.join(' '))}</p></blockquote>` });
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const indent = lines[i].match(/^\s*/)[0].length;
        const text = lines[i].replace(/^\s*[-*]\s+/, '');
        items.push({ indent, text });
        i += 1;
      }
      const minIndent = Math.min(...items.map((it) => it.indent));
      const lis = items
        .map((it) => (it.indent > minIndent ? `<li>· ${inlineMd(it.text)}</li>` : `<li>${inlineMd(it.text)}</li>`))
        .join('');
      blocks.push({ type: 'html', html: `<ul>${lis}</ul>` });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'html', html: `<ol>${items.map((t) => `<li>${inlineMd(t)}</li>`).join('')}</ol>` });
      continue;
    }
    if (/^---+$/.test(line.trim())) { i += 1; continue; }
    const buf = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^\|/.test(lines[i]) &&
      !/^#{2,4}\s/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i]) &&
      !/^!\[[^\]]*\]\([^)]+\)\s*$/.test(lines[i]) &&
      !/^---+$/.test(lines[i].trim())
    ) {
      buf.push(lines[i].trim());
      i += 1;
    }
    if (buf.length) blocks.push({ type: 'html', html: `<p>${inlineMd(buf.join(''))}</p>` });
  }
  return { blocks, assets, title: ARTICLE_TITLE };
}

function renderTemplate(blocks) {
  const parts = blocks.map((b) => (b.type === 'asset' ? `<!--ASSET:${b.key}-->` : b.html));
  return `${parts.join('\n')}\n`;
}

const CODE_CSS = `
  body{margin:0;background:#f6f0e5;padding:22px;width:1280px}
  #card{width:1180px;box-sizing:border-box;background:#221a14;border:1px solid #3a2e22;border-radius:18px;
    padding:26px 34px;font-family:"DejaVu Sans Mono","Noto Sans Mono",monospace;font-size:16px;line-height:1.78;
    color:#efe6d8;white-space:pre-wrap;word-break:break-word}
`;
const TABLE_CSS = `
  body{margin:0;background:#fffdf8;padding:22px;width:1280px}
  #wrap{display:inline-block;max-width:1232px;border:1px solid #e6dac6;border-radius:14px;overflow:hidden;
    font-family:"Noto Sans CJK SC","Noto Sans SC",sans-serif;font-size:16px;color:#241d17;background:#fffdf8}
  table{border-collapse:collapse;width:100%}
  th{background:#fbf1dd;color:#5a3d1a;text-align:left;padding:12px 18px;border-bottom:1.5px solid #e6dac6;font-weight:700}
  td{padding:11px 18px;border-top:1px solid #e6dac6;vertical-align:top;line-height:1.65}
  tr:nth-child(even) td{background:#faf5ea}
`;

async function prepare() {
  mkdirSync(assetsOut, { recursive: true });
  const md = readFileSync(join(srcDir, 'article.md'), 'utf8');
  const { blocks, assets } = parseMarkdown(md);
  writeFileSync(templateFile, renderTemplate(blocks));

  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  try {
    for (const asset of assets) {
      if (asset.kind === 'code') {
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        await page.setContent(
          `<!doctype html><meta charset="utf-8"><style>${CODE_CSS}</style><div id="card">${escapeHtml(asset.text)}</div>`,
        );
        await page.waitForTimeout(150);
        const file = join(assetsOut, `${asset.key}.png`);
        await page.locator('#card').screenshot({ path: file });
        asset.file = file;
        await page.close();
      } else if (asset.kind === 'table') {
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        const [head, ...body] = asset.rows;
        const thead = `<tr>${head.map((c) => `<th>${inlineMd(c).replace(/<\/?span>/g, '')}</th>`).join('')}</tr>`;
        const tbody = body
          .map((r) => `<tr>${r.map((c) => `<td>${inlineMd(c).replace(/<\/?span>/g, '')}</td>`).join('')}</tr>`)
          .join('');
        await page.setContent(
          `<!doctype html><meta charset="utf-8"><style>${TABLE_CSS}</style><div id="wrap"><table><thead>${thead}</thead><tbody>${tbody}</tbody></table></div>`,
        );
        await page.waitForTimeout(150);
        const file = join(assetsOut, `${asset.key}.png`);
        await page.locator('#wrap').screenshot({ path: file });
        asset.file = file;
        await page.close();
      } else if (asset.svg) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 400 }, deviceScaleFactor: 2 });
        await page.goto(`file://${asset.file}`, { waitUntil: 'load' });
        await page.waitForTimeout(200);
        const file = join(assetsOut, `${asset.key}.png`);
        await page.screenshot({ path: file });
        asset.file = file;
        await page.close();
      } else {
        const file = join(assetsOut, `${asset.key}.png`);
        copyFileSync(asset.file, file);
        asset.file = file;
      }
      delete asset.svg;
    }
  } finally {
    await browser.close();
  }
  writeFileSync(metaFile, JSON.stringify({ title: ARTICLE_TITLE, category: ARTICLE_CATEGORY, assets }, null, 2));
  console.log(`BILI_PREPARE_OK assets=${assets.length} template=${templateFile}`);
}

function runBili(args) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = spawnSync('bili', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    let json = null;
    try {
      json = JSON.parse(res.stdout.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop());
    } catch {
      /* fallthrough */
    }
    if (json && json.ok) return json.data;
    const err = json?.error || { code: 'unknown', message: (res.stderr || res.stdout || '').slice(0, 400) };
    const retryAfter = Number(err?.detail?.retry_after || err?.detail?.retry_after_seconds || 0);
    if (err.code === 'rate_limited' && retryAfter > 0 && attempt < 2) {
      console.log(`[bili] rate_limited, waiting ${retryAfter}s ...`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.ceil(retryAfter) * 1000);
      continue;
    }
    throw new Error(`bili ${args.slice(0, 2).join(' ')} failed: ${JSON.stringify(err).slice(0, 600)}`);
  }
  throw new Error('bili retries exhausted');
}

function extractSnippet(data) {
  const snippet = data.snippet || data.html || data.figure || data.content || '';
  const url = data.url || data.image_url || data.imageUrl || (snippet.match(/src="([^"]+)"/) || [])[1] || '';
  if (!snippet || !snippet.includes('<figure')) {
    throw new Error(`unexpected bili article image response: ${JSON.stringify(data).slice(0, 400)}`);
  }
  return { snippet, url };
}

function publish() {
  const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
  const template = readFileSync(templateFile, 'utf8');
  const uploaded = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, 'utf8')) : {};
  let body = template;

  // cover upload (reuse an image upload to obtain a cover URL)
  if (!uploaded.coverUrl) {
    const coverPath = join(assetsOut, 'cover.png');
    copyFileSync(COVER_SRC, coverPath);
    const cover = extractSnippet(runBili(['article', 'image', coverPath, '--caption', 'chromeJSRPC']));
    uploaded.coverUrl = cover.url;
    writeFileSync(resultFile, JSON.stringify(uploaded, null, 2));
    console.log('cover uploaded');
  }

  for (const asset of meta.assets) {
    const token = `<!--ASSET:${asset.key}-->`;
    if (!body.includes(token)) continue;
    if (!uploaded[asset.key]) {
      const caption = asset.caption || '';
      const args = ['article', 'image', asset.file];
      if (caption) args.push('--caption', caption);
      const res = runBili(args);
      uploaded[asset.key] = extractSnippet(res);
      writeFileSync(resultFile, JSON.stringify(uploaded, null, 2));
      console.log(`uploaded ${asset.key} -> ${uploaded[asset.key].url}`);
    }
    body = body.replace(token, uploaded[asset.key].snippet);
  }
  writeFileSync(bodyFile, body);

  if (!uploaded.cvid) {
    const draft = runBili([
      'article', 'draft',
      '--title', meta.title,
      '--file', bodyFile,
      '--category', String(meta.category),
      '--cover', uploaded.coverUrl,
      '--ai',
    ]);
    uploaded.cvid = draft.cvid || draft.id || draft.article_id;
    writeFileSync(resultFile, JSON.stringify(uploaded, null, 2));
    console.log(`draft created cvid=${uploaded.cvid}`);
  }
  if (!uploaded.published) {
    const res = runBili(['article', 'publish', String(uploaded.cvid)]);
    uploaded.published = true;
    uploaded.publishResponse = res;
    writeFileSync(resultFile, JSON.stringify(uploaded, null, 2));
    console.log(`published cvid=${uploaded.cvid}`);
  }
  console.log(`BILI_PUBLISH_OK cvid=${uploaded.cvid}`);
}

const opts = parseArgs(process.argv);
if (opts.prepare) prepare().catch((e) => { console.error(e); process.exit(1); });
else if (opts.publish) { try { publish(); } catch (e) { console.error(e.message || e); process.exit(1); } }
else console.error('usage: publish_bili.mjs --prepare | --publish');
