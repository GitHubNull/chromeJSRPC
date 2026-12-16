#!/usr/bin/env node
/**
 * Full-chain E2E: jsrpc-relay (real binary) + chromeJSRPC test range (test/ submodule,
 * Flask backend) + Chrome (real unpacked extension) + Python SDK (uv run).
 *
 * Steps:
 *  1. start relay and the Flask range server on free ports
 *  2. launch Chrome for Testing (headless, isolated profile in tmp/e2e/chrome-profile)
 *     with the built extension from src/extension/dist
 *  3. open range pages and verify scenario preconditions (CSP, iframe, tabs)
 *  4. drive the extension console UI: fill relay address/token -> save, then add
 *     all registrations from lib/scenario.mjs
 *  5. arrange tab state (red active, yellow latest lastAccessed) and run sdk_check.py
 *  6. assert the Flask backend recorded the orders and login attempts
 *  7. assert the extension's invoke log UI shows calls, take screenshots
 *
 * Artifacts: tmp/e2e/{e2e.log,relay.log,range.log,e2e-report.json,ui-*.png}
 * Override Chrome binary with E2E_CHROME=/path/to/chrome.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createLogger,
  findChrome,
  findRelayBinary,
  freePort,
  httpJson,
  sleep,
  startRangeServer,
  startRelay,
  stopChild,
  waitFor,
} from './lib/harness.mjs';
import {
  addRegistration,
  configureRelay,
  launchChromeContext,
  openExtensionConsole,
  waitForServiceWorker,
} from './lib/browser.mjs';
import { EXPECTED_FUNCTIONS, REGISTRATIONS, openScenarioPages, verifyLabs } from './lib/scenario.mjs';
import { prepareTabSelection } from './lib/tabs.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const tmpDir = join(repoRoot, 'tmp', 'e2e');
const profileDir = join(tmpDir, 'chrome-profile');
const logFile = join(tmpDir, 'e2e.log');
const reportFile = join(tmpDir, 'e2e-report.json');
const relayLog = join(tmpDir, 'relay.log');
const rangeLog = join(tmpDir, 'range.log');
const distDir = join(repoRoot, 'src', 'extension', 'dist');
const sdkDir = join(repoRoot, 'src', 'sdk');
const sdkCheck = join(__dirname, 'sdk_check.py');
const TOKEN = 'e2e-token-' + Math.random().toString(36).slice(2, 10);

function tailOf(file, lines) {
  if (!existsSync(file)) return '';
  return readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n');
}

async function assertBackendState(rangeUrl, sdkSteps, log) {
  const ordersRes = await httpJson(`${rangeUrl}/api/orders`);
  if (
    ordersRes.status !== 200 ||
    ordersRes.body.ok !== true ||
    !Array.isArray(ordersRes.body.orders)
  ) {
    throw new Error(`读取靶场 /api/orders 失败: ${JSON.stringify(ordersRes)}`);
  }
  const expectedOrders = { ...sdkSteps.sync.orders, ...sdkSteps.async.orders };
  for (const [orderId, signature] of Object.entries(expectedOrders)) {
    const found = ordersRes.body.orders.find((item) => item.orderId === orderId);
    if (!found) {
      throw new Error(`靶场后端未记录订单 ${orderId}: ${JSON.stringify(ordersRes.body.orders)}`);
    }
    if (found.signature !== signature) {
      throw new Error(`订单 ${orderId} 签名与 SDK 返回值不一致: ${found.signature} != ${signature}`);
    }
  }
  const vaultWrongRes = await httpJson(`${rangeUrl}/api/vault/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'vault-user', cipher: sdkSteps.sync.vault.wrongCipher }),
  });
  if (vaultWrongRes.status !== 401 || vaultWrongRes.body.ok !== false) {
    throw new Error(`靶场后端未拒绝错误 RSA 密文: ${JSON.stringify(vaultWrongRes)}`);
  }
  const recordsRes = await httpJson(`${rangeUrl}/api/records`);
  if (
    recordsRes.status !== 200 ||
    recordsRes.body.ok !== true ||
    !Array.isArray(recordsRes.body.logins) ||
    !Array.isArray(recordsRes.body.vaultLogins)
  ) {
    throw new Error(`读取靶场 /api/records 失败: ${JSON.stringify(recordsRes)}`);
  }
  const logins = recordsRes.body.logins;
  if (!logins.some((item) => item.username === 'demo' && item.ok === true)) {
    throw new Error(`靶场后端缺少 demo 成功登录记录: ${JSON.stringify(logins)}`);
  }
  if (!logins.some((item) => item.username === 'demo' && item.ok === false)) {
    throw new Error(`靶场后端缺少 demo 失败登录记录: ${JSON.stringify(logins)}`);
  }
  const vaultLogins = recordsRes.body.vaultLogins;
  if (!vaultLogins.some((item) => item.username === 'vault-user' && item.ok === true)) {
    throw new Error(`靶场后端缺少 RSA 登录成功记录: ${JSON.stringify(vaultLogins)}`);
  }
  if (!vaultLogins.some((item) => item.username === 'vault-user' && item.ok === false)) {
    throw new Error(`靶场后端缺少 RSA 登录失败记录: ${JSON.stringify(vaultLogins)}`);
  }
  log(
    `range backend recorded ${ordersRes.body.orders.length} orders, ${logins.length} login attempts, ${vaultLogins.length} RSA login attempts`,
  );
  return {
    orderIds: ordersRes.body.orders.map((item) => item.orderId),
    loginAttempts: logins.length,
    vaultLoginAttempts: vaultLogins.length,
  };
}

async function main() {
  mkdirSync(tmpDir, { recursive: true });
  const log = createLogger(logFile);
  rmSync(profileDir, { recursive: true, force: true });

  if (!existsSync(join(distDir, 'manifest.json')) || !existsSync(join(distDir, 'background.js'))) {
    throw new Error('src/extension/dist 不完整，请先在 src/extension 执行 pnpm build');
  }

  const relayBin = findRelayBinary(repoRoot);
  const chromePath = findChrome();
  log(`relay binary: ${relayBin}`);
  log(`chrome: ${chromePath}`);

  const rangePort = await freePort();
  const rangeUrl = `http://127.0.0.1:${rangePort}`;
  const relayPort = await freePort();
  const relayHttp = `http://127.0.0.1:${relayPort}`;
  const relayWs = `ws://127.0.0.1:${relayPort}/ws/agent`;
  log(`relay port: ${relayPort}; range: ${rangeUrl}`);

  let relayProcess = null;
  let rangeProcess = null;
  let context = null;
  let exitCode = 1;
  const report = { ok: false, steps: {} };

  try {
    rangeProcess = startRangeServer({ repoRoot, port: rangePort, logFile: rangeLog, log });
    relayProcess = startRelay({
      bin: relayBin,
      port: relayPort,
      token: TOKEN,
      logFile: relayLog,
      log,
    });

    await waitFor(
      async () => {
        const res = await httpJson(`${rangeUrl}/api/health`);
        return res.status === 200 && res.body.status === 'ok';
      },
      20000,
      250,
      'range /api/health',
    );
    log('range server is healthy (Flask)');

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

    context = await launchChromeContext({ chromePath, profileDir, distDir });

    const sw = await waitForServiceWorker(context, 20000);
    const extensionId = new URL(sw.url()).host;
    log(`extension service worker: ${sw.url()}`);
    report.steps.serviceWorker = sw.url();

    const pages = await openScenarioPages(context, rangeUrl, log);
    report.steps.preconditions = {
      strictEvalBlocked: true,
      iframeChildOnly: true,
      tabPages: Object.keys(pages).filter((key) => key.includes(':')),
    };

    await verifyLabs(context, rangeUrl, log);
    report.steps.labs = { total: 15, chapters: 4, progressToggle: true };

    const appPage = await openExtensionConsole(context, extensionId);
    log('extension console opened');

    await configureRelay(appPage, relayWs, TOKEN, waitFor);
    log('extension connected to relay via settings UI');

    await appPage.getByRole('tab', { name: /函数注册/ }).click();
    await appPage
      .getByRole('button', { name: '新增注册' })
      .waitFor({ state: 'visible', timeout: 8000 });
    for (const reg of REGISTRATIONS) {
      await addRegistration(appPage, reg);
    }
    log(`${REGISTRATIONS.length} registrations created via dialog UI`);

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
        return EXPECTED_FUNCTIONS.every((name) => names.has(name));
      },
      20000,
      300,
      'relay hello functions',
    );
    log(`relay lists agent with ${EXPECTED_FUNCTIONS.length} functions`);
    report.steps.agentRegistered = true;

    const tabIds = await prepareTabSelection(appPage, log);
    report.steps.tabs = tabIds;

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
        '--tab-blue',
        String(tabIds.blue),
      ],
      { cwd: repoRoot, encoding: 'utf8', timeout: 180000, env: { ...process.env } },
    );
    if (sdkRun.stdout) log(`[sdk stdout] ${sdkRun.stdout.trim()}`);
    if (sdkRun.stderr) log(`[sdk stderr] ${sdkRun.stderr.trim()}`);
    if (sdkRun.status !== 0) throw new Error(`SDK 验收脚本失败 (exit=${sdkRun.status})`);
    const marker = 'E2E_SDK_OK ';
    const line = (sdkRun.stdout || '').split('\n').find((l) => l.startsWith(marker));
    if (!line) throw new Error('SDK 验收脚本未输出 E2E_SDK_OK');
    const sdkSteps = JSON.parse(line.slice(marker.length));
    report.steps.sdk = sdkSteps;
    log('SDK acceptance passed (sync + async + backend + edge cases)');

    report.steps.backend = await assertBackendState(rangeUrl, sdkSteps, log);

    await appPage.getByRole('tab', { name: /调用记录/ }).click();
    const logBody = appPage.locator('.p-datatable-tbody:visible');
    await waitFor(
      async () => (await logBody.locator('tr').count()) > 0,
      8000,
      300,
      'invoke logs visible',
    );
    const logText = await logBody.innerText();
    if (!logText.includes('rangeEncrypt')) {
      throw new Error('调用记录中没有出现 rangeEncrypt');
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
    await stopChild(rangeProcess);
    writeFileSync(reportFile, JSON.stringify(report, null, 2));
    if (!report.ok) {
      const relayTail = tailOf(relayLog, 25);
      if (relayTail) log(`--- relay.log tail ---\n${relayTail}`);
      const rangeTail = tailOf(rangeLog, 25);
      if (rangeTail) log(`--- range.log tail ---\n${rangeTail}`);
    }
  }
  process.exit(exitCode);
}

main().catch((err) => {
  const message = err && err.stack ? err.stack : String(err);
  console.error(`E2E_FAIL (unhandled): ${message}`);
  try {
    writeFileSync(reportFile, JSON.stringify({ ok: false, error: message }, null, 2));
  } catch {
    /* ignore */
  }
  process.exit(1);
});
