#!/usr/bin/env node
/**
 * Builds the promo article: renders article.md with marked into a warm
 * editorial HTML page, copies images (real captures + arch diagram + cover)
 * into tmp/promo/article/ and writes the Markdown copy for Bilibili paste.
 *
 * Usage: node article/build_article.mjs
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Marked } from 'marked';

import { articleDir, assetsDir, promoDir, videoDir } from '../lib/paths.mjs';

const srcDir = join(promoDir, 'article');

function copyIfExists(src, dest) {
  if (!existsSync(src)) throw new Error(`missing article asset: ${src}`);
  copyFileSync(src, dest);
}

function main() {
  const outAssets = join(articleDir, 'assets');
  mkdirSync(outAssets, { recursive: true });

  copyIfExists(join(srcDir, 'arch.svg'), join(outAssets, 'arch.svg'));
  copyIfExists(join(videoDir, 'cover-16x9.png'), join(outAssets, 'cover.png'));
  for (const name of [
    'range-login.png',
    'ext-dialog.png',
    'ext-registrations.png',
    'ext-logs.png',
    'range-home.png',
    'lab-01.png',
  ]) {
    copyIfExists(join(assetsDir, name), join(outAssets, name));
  }

  const markdown = readFileSync(join(srcDir, 'article.md'), 'utf8');
  const firstLine = markdown.split('\n').find((l) => l.startsWith('# ')) || '# chromeJSRPC';
  const title = firstLine.replace(/^#\s+/, '').trim();
  const bodyMd = markdown.replace(/^#\s+.+\n/, '');
  const marked = new Marked({ gfm: true, breaks: false });
  const bodyHtml = marked.parse(bodyMd);

  const css = readFileSync(join(srcDir, 'article.css'), 'utf8');
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · chromeJSRPC</title>
<style>${css}</style>
</head>
<body>
<div class="page">
  <img class="cover" src="assets/cover.png" alt="chromeJSRPC 封面">
  <div class="masthead">
    <span class="badge">chromeJSRPC · 开源上手指南</span>
    <h1>${title}</h1>
    <div class="meta">版本 v0.1.0 · MIT License · 三端开源 + 4 章 15 关闯关靶场 · 仅限已授权测试与合法用途</div>
  </div>
  <main class="article">
${bodyHtml}
  </main>
  <footer class="foot">
    <span><b>GitHubNull/chromeJSRPC</b> · github.com/GitHubNull/chromeJSRPC</span>
    <span>开源 · MIT · 请仅用于已授权的测试目标与合法用途</span>
  </footer>
</div>
</body>
</html>
`;

  writeFileSync(join(articleDir, 'article.html'), html);
  writeFileSync(join(articleDir, 'article.md'), markdown);
  console.log(`ARTICLE_OK ${join(articleDir, 'article.html')}`);
  console.log(`ARTICLE_OK ${join(articleDir, 'article.md')}`);
}

main();
