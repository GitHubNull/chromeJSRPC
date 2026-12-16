#!/usr/bin/env node
/**
 * Full-chain E2E: jsrpc-relay (real binary) + Chrome (real unpacked extension)
 * + fixture target page + Python SDK (uv run).
 *
 * Steps:
 *  1. start relay on a free port, start local static server for fixture/target.html
 *  2. launch Chrome for Testing (headless, isolated profile in tmp/e2e/chrome-profile)
 *     with the built extension from src/extension/dist
 *  3. drive the extension console UI: fill relay address/token -> save, then add
 *     three registrations (path mode, expression mode, throwing function)
 *  4. run scripts/e2e/sdk_check.py through uv against the real relay
 *  5. assert the extension's invoke log UI shows calls, take screenshots
 *
 * Artifacts: tmp/e2e/{e2e.log,relay.log,e2e-report.json,ui-*.png}
 * Override Chrome binary with E2E_CHROME=/path/to/chrome.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const tmpDir = join(repoRoot, 'tmp', 'e2e');
const profileDir = join(tmpDir, 'chrome-profile');
const logFile = join(tmpDir, 'e2e.log');
const reportFile = join(tmpDir, 'e2e-report.json');
const distDir = join(repoRoot, 'src', 'extension', 'dist');
const sdkDir = join(repoRoot, 'src', 'sdk');
const fixtureDir = join(__dirname, 'fixture');
const sdkCheck = join(__dirname, 'sdk_check.py');
const TOKEN = 'e2e-token-' + Math.random().toString(36).slice(2, 10);

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  try {
    writeFileSync(logFile, line + '\n', { flag: 'a' });
  } catch {
    /* ignore log write failures */
  }
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

async function waitFor(check, timeoutMs, intervalMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`等待超时 (${label})${lastErr ? `: ${lastErr}` : ''}`);
}

function freePort() {
  return new Promise((res, rej) => {
    const srv = createNetServer();
    srv.once('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
}

async function httpJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}

function findRelayBinary() {
  const candidates = [
    join(repoRoot, 'src', 'relay', 'target', 'release', 'jsrpc-relay'),
    join(repoRoot, 'src', 'relay', 'target', 'debug', 'jsrpc-relay'),
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  throw new Error('找不到 jsrpc-relay 二进制，请先在 src/relay 执行 cargo build --release');
}

function findChrome() {
  if (process.env.E2E_CHROME && existsSync(process.env.E2E_CHROME)) return process.env.E2E_CHROME;
  const cacheRoot = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cacheRoot)) {
    const dirs = readdirSync(cacheRoot)
      .map((name) => ({ name, match: /^chromium-(\d+)$/.exec(name) }))
      .filter((d) => d.match)
      .sort((a, b) => Number(b.match[1]) - Number(a.match[1]));
    for (const dir of dirs) {
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const candidate = join(cacheRoot, dir.name, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  for (const candidate of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('找不到 Chrome/Chromium，可用环境变量 E2E_CHROME 指定');
}

function startFixtureServer() {
  return new Promise((res, rej) => {
    const server = createServer((req, resp) => {
      let urlPath = '/';
      try {
        urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      } catch {
        /* keep default */
      }
      const rel = urlPath === '/' ? 'target.html' : urlPath.replace(/^\/+/, '');
      const filePath = resolve(fixtureDir, rel);
      if (!filePath.startsWith(fixtureDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
        resp.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        resp.end('not found');
        return;
      }
      const type = filePath.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream';
      resp.writeHead(200, { 'content-type': type });
      resp.end(readFileSync(filePath));
    });
    server.once('error', rej);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      res({ server, port, targetUrl: `http://127.0.0.1:${port}/target.html` });
    });
  });
}

function startRelay(bin, port) {
  const relayLog = join(tmpDir, 'relay.log');
  writeFileSync(relayLog, '');
  const fd = openSync(relayLog, 'a');
  const child = spawn(
    bin,
    ['--listen', `127.0.0.1:${port}`, '--token', TOKEN, '--call-timeout-ms', '20000'],
    { stdio: ['ignore', fd, fd], env: { ...process.env } },
  );
  child.on('error', (err) => log(`[relay] spawn error: ${err.message}`));
  return child;
}

function stopChild(child) {
  return new Promise((res) => {
    if (!child || child.exitCode !== null) {
      res();
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      res();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      res();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      res();
    }
  });
}

async function waitForServiceWorker(context, timeoutMs) {
  const existing = context.serviceWorkers().find((w) => w.url().includes('background.js'));
  if (existing) return existing;
  return context.waitForEvent('serviceworker', {
    timeout: timeoutMs,
    predicate: (w) => w.url().includes('background.js'),
  });
}

async function addRegistration(appPage, reg) {
  await appPage.getByRole('button', { name: '新增注册' }).click();
  const dialog = appPage.locator('.p-dialog');
  await dialog.waitFor({ state: 'visible', timeout: 8000 });
  await dialog.locator('#reg-name').fill(reg.name);
  await dialog.locator('#reg-pattern').fill(reg.pattern);
  if (reg.mode === 'expression') {
    await dialog.getByText('JS 函数表达式', { exact: true }).click();
    await dialog.locator('#reg-code').fill(reg.code);
  } else {
    await dialog.locator('#reg-path').fill(reg.path);
  }
  if (reg.description) await dialog.locator('#reg-desc').fill(reg.description);
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 10000 });
  const row = appPage.locator('.p-datatable-tbody:visible').getByText(reg.name, { exact: true }).first();
  await row.waitFor({ state: 'visible', timeout: 10000 });
}

async function main() {
  mkdirSync(tmpDir, { recursive: true });
  writeFileSync(logFile, '');
  rmSync(profileDir, { recursive: true, force: true });

  if (!existsSync(join(distDir, 'manifest.json')) || !existsSync(join(distDir, 'background.js'))) {
    throw new Error('src/extension/dist 不完整，请先在 src/extension 执行 pnpm build');
  }

  const relayBin = findRelayBinary();
  const chromePath = findChrome();
  log(`relay binary: ${relayBin}`);
  log(`chrome: ${chromePath}`);

  const relayPort = await freePort();
  const relayHttp = `http://127.0.0.1:${relayPort}`;
  const relayWs = `ws://127.0.0.1:${relayPort}/ws/agent`;
  log(`relay port: ${relayPort}`);

  const fixture = await startFixtureServer();
  log(`fixture page: ${fixture.targetUrl}`);

  let relayProcess = null;
  let context = null;
  let exitCode = 1;
  const report = { ok: false, steps: {} };

  try {
    relayProcess = startRelay(relayBin, relayPort);
    await waitFor(
      async () => {
        const res = await httpJson(`${relayHttp}/health`);
        return res.status === 200 && res.body.status === 'ok';
      },
      10000,
      200,
      'relay health',
    );
    log('relay is healthy');

    context = await chromium.launchPersistentContext(profileDir, {
      executablePath: chromePath,
      headless: true,
      viewport: { width: 1280, height: 900 },
      args: [
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
      ],
    });

    const sw = await waitForServiceWorker(context, 20000);
    const extensionId = new URL(sw.url()).host;
    log(`extension service worker: ${sw.url()}`);
    report.steps.serviceWorker = sw.url();

    const targetPage = await context.newPage();
    await targetPage.goto(fixture.targetUrl, { waitUntil: 'load' });
    const demoReady = await targetPage.evaluate(() => typeof window.DemoCrypto?.encrypt === 'function');
    if (!demoReady) throw new Error('fixture 页面未正确加载 DemoCrypto');
    log('fixture page loaded with DemoCrypto');

    const appPage = await context.newPage();
    await appPage.goto(`chrome-extension://${extensionId}/app.html`, { waitUntil: 'load' });
    await appPage.locator('.topbar').waitFor({ state: 'visible', timeout: 10000 });
    log('extension console opened');

    // --- Settings: configure relay address + token through the UI ---
    await appPage.getByRole('tab', { name: /连接设置/ }).click();
    await appPage.locator('#set-relay').waitFor({ state: 'visible', timeout: 8000 });
    await appPage.locator('#set-relay').fill(relayWs);
    await appPage.locator('#set-token').fill(TOKEN);
    await appPage.getByRole('button', { name: '保存并重连' }).click();
    await waitFor(
      async () => (await appPage.getByText('已连接 relay').count()) > 0,
      20000,
      300,
      'extension connected status',
    );
    log('extension connected to relay via settings UI');

    // --- Registrations: create through the dialog ---
    await appPage.getByRole('tab', { name: /函数注册/ }).click();
    await appPage.getByRole('button', { name: '新增注册' }).waitFor({ state: 'visible', timeout: 8000 });
    await addRegistration(appPage, {
      name: 'demoEncrypt',
      pattern: '<all_urls>',
      mode: 'path',
      path: 'DemoCrypto.encrypt',
      description: '演示加密（路径模式，保留 this）',
    });
    await addRegistration(appPage, {
      name: 'demoEncodeAsync',
      pattern: '<all_urls>',
      mode: 'expression',
      code: 'async (data) => window.DemoCrypto.encodeAsync(data)',
      description: '演示异步编码（表达式模式）',
    });
    await addRegistration(appPage, {
      name: 'demoCheckedDiv',
      pattern: '<all_urls>',
      mode: 'path',
      path: 'DemoCrypto.checkedDiv',
      description: 'x=0 时抛错，用于批量失败隔离',
    });
    log('three registrations created via dialog UI');

    // Wait until relay sees the agent with all three functions.
    await waitFor(
      async () => {
        const res = await httpJson(`${relayHttp}/api/v1/agents`, {
          headers: { authorization: `Bearer ${TOKEN}` },
        });
        if (res.status !== 200 || !Array.isArray(res.body.agents) || res.body.agents.length === 0) {
          return false;
        }
        const names = new Set(
          res.body.agents.flatMap((a) => (a.functions || []).map((f) => f.name)),
        );
        return ['demoEncrypt', 'demoEncodeAsync', 'demoCheckedDiv'].every((n) => names.has(n));
      },
      15000,
      300,
      'relay hello functions',
    );
    log('relay lists agent with 3 functions');
    report.steps.agentRegistered = true;

    // --- Python SDK against the real stack ---
    const sdkRun = spawnSync(
      'uv',
      [
        'run',
        '--project',
        sdkDir,
        'python',
        sdkCheck,
        '--url',
        relayHttp,
        '--token',
        TOKEN,
      ],
      { cwd: repoRoot, encoding: 'utf8', timeout: 120000, env: { ...process.env } },
    );
    if (sdkRun.stdout) log(`[sdk stdout] ${sdkRun.stdout.trim()}`);
    if (sdkRun.stderr) log(`[sdk stderr] ${sdkRun.stderr.trim()}`);
    if (sdkRun.status !== 0) {
      throw new Error(`SDK 验收脚本失败 (exit=${sdkRun.status})`);
    }
    const marker = 'E2E_SDK_OK ';
    const line = (sdkRun.stdout || '').split('\n').find((l) => l.startsWith(marker));
    if (!line) throw new Error('SDK 验收脚本未输出 E2E_SDK_OK');
    report.steps.sdk = JSON.parse(line.slice(marker.length));
    log('SDK acceptance passed (sync + async + batch + errors)');

    // --- Invoke logs visible in extension UI ---
    await appPage.getByRole('tab', { name: /调用记录/ }).click();
    const logBody = appPage.locator('.p-datatable-tbody:visible');
    await waitFor(
      async () => (await logBody.locator('tr').count()) > 0,
      8000,
      300,
      'invoke logs visible',
    );
    const logText = await logBody.innerText();
    if (!logText.includes('demoEncrypt')) {
      throw new Error('调用记录中没有出现 demoEncrypt');
    }
    const rows = await logBody.locator('tr').count();
    report.steps.invokeLogRows = rows;
    await sleep(400);
    await appPage.screenshot({ path: join(tmpDir, 'ui-logs.png') });
    await appPage.getByRole('tab', { name: /函数注册/ }).click();
    await sleep(300);
    await appPage.screenshot({ path: join(tmpDir, 'ui-registrations.png') });
    log(`invoke log UI shows ${rows} rows; screenshots saved to tmp/e2e/`);

    report.ok = true;
    exitCode = 0;
    log('E2E_OK');
  } catch (err) {
    report.error = err instanceof Error ? `${err.message}\n${err.stack || ''}` : String(err);
    log(`E2E_FAIL: ${report.error}`);
  } finally {
    try {
      if (context) await context.close();
    } catch (err) {
      log(`close context error: ${err}`);
    }
    await stopChild(relayProcess);
    await new Promise((res) => fixture.server.close(() => res()));
    writeFileSync(reportFile, JSON.stringify(report, null, 2));
    if (!report.ok) {
      const relayLog = join(tmpDir, 'relay.log');
      if (existsSync(relayLog)) {
        const tail = readFileSync(relayLog, 'utf8').split('\n').slice(-25).join('\n');
        log(`--- relay.log tail ---\n${tail}`);
      }
    }
  }
  process.exit(exitCode);
}

main().catch((err) => {
  log(`E2E_FAIL (unhandled): ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
