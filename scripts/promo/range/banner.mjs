#!/usr/bin/env node
/**
 * Renders the warm editorial banner for the range repo README
 * (test/ submodule, GitHubNull/chromeJSRPC-range): 1920x600 PNG.
 *
 * Usage: node range/banner.mjs
 * Output: tmp/promo/range/range-banner.png
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { findChrome } from '../../e2e/lib/harness.mjs';
import { repoRoot, tmpPromo } from '../lib/paths.mjs';

const outDir = join(tmpPromo, 'range');
const outFile = join(outDir, 'range-banner.png');

const CHAPTERS = [
  { n: '01', title: '入门篇', subtitle: '跑通第一次远程调用', count: 5, tone: '#2f6f5e', soft: '#e7f2ed', border: '#bfdccf' },
  { n: '02', title: '进阶篇', subtitle: '理解扩展与页面机制', count: 5, tone: '#9a6a16', soft: '#fbf1dd', border: '#ecd6ab' },
  { n: '03', title: '实战篇', subtitle: '与后端协作', count: 3, tone: '#9a4630', soft: '#f9ebe4', border: '#e9c6b8' },
  { n: '04', title: '挑战篇', subtitle: '真实世界的难题', count: 2, tone: '#6d3f6e', soft: '#f4ecf4', border: '#dcc3dd' },
];

function buildHtml() {
  const favicon = readFileSync(join(repoRoot, 'test', 'static', 'favicon.svg'), 'utf8');
  const cards = CHAPTERS.map(
    (c) => `<div class="ch" style="--tone:${c.tone};--soft:${c.soft};--tborder:${c.border}">
      <div class="ch-kicker">CHAPTER ${c.n}</div>
      <div class="ch-count">${c.count} 关</div>
      <h3>${c.title}</h3>
      <p>${c.subtitle}</p>
    </div>`,
  ).join('\n');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><style>
  :root {
    --ink: #241d17; --ink2: #4b3f33; --muted: #8a7a68;
    --border: #e6dac6; --brand: #a2661d; --brand-soft: #fbf1dd;
    --sans: "Inter", "Noto Sans CJK SC", "Noto Sans SC", "PingFang SC", sans-serif;
    --serif: "Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", Georgia, serif;
    --mono: "DejaVu Sans Mono", "Noto Sans Mono", monospace;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1920px; height: 600px; overflow: hidden; }
  .banner {
    position: relative; width: 1920px; height: 600px; padding: 52px 84px 52px;
    display: flex; justify-content: space-between; gap: 58px;
    background:
      radial-gradient(920px 520px at 88% -12%, rgba(226, 176, 100, .38), transparent 64%),
      radial-gradient(760px 460px at -4% 112%, rgba(47, 111, 94, .17), transparent 62%),
      radial-gradient(600px 340px at 58% 118%, rgba(154, 70, 48, .1), transparent 64%),
      linear-gradient(135deg, #faf4e9 0%, #f6f0e5 52%, #f1e7d4 100%);
    color: var(--ink); font-family: var(--sans);
  }
  .banner::before {
    content: ""; position: absolute; inset: 0;
    background-image:
      linear-gradient(rgba(36, 29, 23, .05) 1px, transparent 1px),
      linear-gradient(90deg, rgba(36, 29, 23, .05) 1px, transparent 1px);
    background-size: 58px 58px;
    -webkit-mask-image: radial-gradient(closest-side at 42% 48%, rgba(0,0,0,.9), transparent 92%);
    mask-image: radial-gradient(closest-side at 42% 48%, rgba(0,0,0,.9), transparent 92%);
    pointer-events: none;
  }
  .banner::after {
    content: ""; position: absolute; inset: 0;
    box-shadow: inset 0 0 130px rgba(120, 86, 40, .14);
    pointer-events: none;
  }
  .left { position: relative; z-index: 2; flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 14px; }
  .brand svg { width: 54px; height: 54px; flex: none; filter: drop-shadow(0 8px 16px rgba(60, 40, 16, .25)); }
  .brand b { font: 800 29px var(--sans); letter-spacing: .4px; }
  .brand .sep { width: 1px; height: 22px; background: var(--border); margin: 0 2px; }
  .brand span { font: 500 21px var(--sans); color: var(--muted); }
  .eyebrow {
    display: inline-flex; align-self: flex-start; margin-top: 18px; padding: 8px 16px;
    border-radius: 999px; border: 1px solid var(--brand-soft);
    background: var(--brand-soft); color: var(--brand);
    font: 700 13.5px var(--sans); letter-spacing: 2.8px;
  }
  h1 { margin-top: 14px; font: 900 78px/1.14 var(--serif); letter-spacing: 1px; }
  h1 .accent { color: var(--brand); }
  .sub { margin-top: 14px; font: 500 22px/1.55 var(--sans); color: var(--ink2); max-width: 1000px; }
  .pills { margin-top: auto; display: flex; gap: 10px; flex-wrap: wrap; }
  .pill {
    display: inline-flex; align-items: center; gap: 8px; padding: 9px 16px;
    border-radius: 999px; background: rgba(255, 253, 248, .88); border: 1px solid var(--border);
    font: 600 16.5px var(--sans); color: #5b4a37; white-space: nowrap;
  }
  .pill i { width: 7px; height: 7px; border-radius: 50%; background: var(--brand); display: block; }
  .right {
    position: relative; z-index: 2; width: 668px; flex: none;
    display: flex; flex-direction: column; justify-content: center;
  }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .ch {
    position: relative; background: #fffdf8; border: 1px solid var(--border); border-radius: 18px;
    padding: 18px 20px 16px 24px;
    box-shadow: 0 20px 44px -30px rgba(75, 48, 20, .5), 0 1px 2px rgba(70, 45, 15, .05);
    overflow: hidden;
  }
  .ch::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 5px; background: var(--tone); }
  .ch-kicker { font: 700 12.5px var(--mono); letter-spacing: 2px; color: var(--tone); }
  .ch-count {
    position: absolute; right: 14px; top: 13px; padding: 3px 9px; border-radius: 999px;
    background: var(--soft); border: 1px solid var(--tborder); color: var(--tone);
    font: 800 13.5px var(--mono);
  }
  .ch h3 { margin-top: 10px; font: 900 35px/1.1 var(--serif); }
  .ch p { margin-top: 6px; font: 500 17.5px/1.4 var(--sans); color: var(--muted); }
  .level-hint {
    margin-top: 16px; padding: 12px 18px; border-radius: 15px;
    background: rgba(34, 26, 20, .92); color: #f3e9d7;
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    font: 600 15px var(--mono); letter-spacing: .2px; white-space: nowrap;
  }
  .level-hint b { color: #f0c27c; font-weight: 700; }
  .foot {
    position: absolute; left: 84px; right: 84px; bottom: 15px; z-index: 3;
    display: flex; justify-content: space-between; align-items: center;
    font: 600 14px var(--sans); letter-spacing: 1.1px; color: var(--muted);
  }
  .foot .repo { font-family: var(--mono); letter-spacing: .3px; color: #8d6a3c; }
</style></head>
<body>
  <div class="banner">
    <div class="left">
      <div class="brand">
        ${favicon.replace('<svg ', '<svg width="54" height="54" ')}
        <b>chromeJSRPC</b><span class="sep"></span><span>测试目标靶场</span>
      </div>
      <div class="eyebrow">GRADED LAB · 4 CHAPTERS · 15 LEVELS</div>
      <h1>从第一声问候，<br>到<span class="accent">闭包里的 RSA</span>。</h1>
      <p class="sub">一条由浅入深的 chromeJSRPC 闯关路线：从注册第一个页面函数，<br>到 expression、严格 CSP、多标签页、后端会话、iframe 边界，最后走进闭包里的 RSA。</p>
      <div class="pills">
        <span class="pill"><i></i>Flask 后端 + 真实页面函数</span>
        <span class="pill"><i></i>17 个可注册函数</span>
        <span class="pill"><i></i>本地闯关进度</span>
        <span class="pill"><i></i>/lab/01 – /lab/15</span>
      </div>
    </div>
    <div class="right">
      <div class="grid">
        ${cards}
      </div>
      <div class="level-hint">
        <span>关卡地图 <b>/</b> · 简报 · 知识点 · 步骤 · 验收 · 参考解法</span>
        <span><b>L01 → L15</b></span>
      </div>
    </div>
    <div class="foot">
      <span>chromeJSRPC-range · Flask 后端 · 页面函数 · 本地进度</span>
      <span class="repo">github.com/GitHubNull/chromeJSRPC-range</span>
    </div>
  </div>
</body></html>`;
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const htmlPath = join(outDir, 'range-banner.html');
  writeFileSync(htmlPath, buildHtml());
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 600 }, deviceScaleFactor: 1 });
    await page.goto(`file://${htmlPath}`, { waitUntil: 'load' });
    await page.waitForTimeout(300);
    await page.screenshot({ path: outFile });
    console.log(`RANGE_BANNER_OK ${outFile}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
