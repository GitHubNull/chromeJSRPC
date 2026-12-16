#!/usr/bin/env node
/**
 * Renders the 7 Douyin 3:4 (1080x1440) image-text cards from cards.html and
 * writes the paired caption text.
 *
 * Usage: node cards/build_cards.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { findChrome } from '../../e2e/lib/harness.mjs';
import { startStaticServer } from '../lib/static-server.mjs';
import { assetsDir, cardsDir, promoDir } from '../lib/paths.mjs';

const CARD_COUNT = 7;

const CAPTION = `网页里的加密函数，不用抄，直接用 Python 调。

chromeJSRPC：Python SDK → Rust relay → Chrome 扩展 → 目标页面
不复制算法，直接调用页面原始上下文里的已有 JS 函数，把加密 / 签名 / 编码变成 HTTP API。

✅ path 注册免 eval，兼容严格 CSP
✅ expression 模式灵活组合，支持 async / Promise
✅ 批量一次请求往返、单项失败隔离、超时语义完整
✅ 多标签页 · 严格 CSP · 闭包 RSA 都有覆盖
✅ 自带 4 章 15 关闯关靶场，一路从入门打到实战
✅ Rust relay + Chrome MV3 扩展 + Python SDK，三端开源（MIT）

GitHub 搜索：GitHubNull/chromeJSRPC

⚠️ 仅限已授权的测试目标与合法用途

#网络安全 #渗透测试 #Python #JavaScript #逆向 #开源项目 #编程`;

async function main() {
  mkdirSync(cardsDir, { recursive: true });
  const server = await startStaticServer([
    { prefix: '/assets/', dir: assetsDir },
    { prefix: '/', dir: join(promoDir, 'cards') },
  ]);
  const browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--hide-scrollbars', '--force-device-scale-factor=1', '--font-render-hinting=none'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1440 }, deviceScaleFactor: 1 });
    await page.goto(`${server.url}/cards.html`, { waitUntil: 'load' });
    await page.waitForFunction('window.__cardsReady === true', null, { timeout: 15000 });
    for (let i = 0; i < CARD_COUNT; i += 1) {
      await page.evaluate((idx) => window.__showCard(idx), i);
      await page.waitForTimeout(120);
      const file = join(cardsDir, `card-${String(i + 1).padStart(2, '0')}.png`);
      await page.screenshot({ path: file });
      console.log(`[cards] card ${i + 1}/${CARD_COUNT} -> ${file}`);
    }
    writeFileSync(join(cardsDir, 'caption.txt'), `${CAPTION}\n`);
    console.log('[cards] caption -> caption.txt');
    console.log('CARDS_OK');
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
