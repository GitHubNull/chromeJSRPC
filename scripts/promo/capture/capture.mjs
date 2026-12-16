#!/usr/bin/env node
/**
 * Promo asset capture: boots the real stack (relay + Flask range + Chrome with
 * the built extension), drives it into demo states and saves high-DPI
 * screenshots + real SDK call outputs into tmp/promo/assets/.
 *
 * Usage: node capture/capture.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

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
} from '../../e2e/lib/harness.mjs';
import {
  addRegistration,
  configureRelay,
  openExtensionConsole,
  waitForServiceWorker,
} from '../../e2e/lib/browser.mjs';
import { EXPECTED_FUNCTIONS, REGISTRATIONS } from '../../e2e/lib/scenario.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const outDir = join(repoRoot, 'tmp', 'promo', 'assets');
const logDir = join(repoRoot, 'tmp', 'promo', 'logs');
const profileDir = join(repoRoot, 'tmp', 'promo', 'chrome-profile');
const distDir = join(repoRoot, 'src', 'extension', 'dist');
const sdkDir = join(repoRoot, 'src', 'sdk');
const TOKEN = 'promo-demo-token';
const VIEWPORT = { width: 1440, height: 900 };
const SCALE = 2;

async function launchPromoContext(chromePath) {
  return chromium.launchPersistentContext(profileDir, {
    executablePath: chromePath,
    headless: true,
    viewport: VIEWPORT,
    deviceScaleFactor: SCALE,
    args: [
      `--disable-extensions-except=${distDir}`,
      `--load-extension=${distDir}`,
      `--force-device-scale-factor=${SCALE}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--hide-scrollbars',
    ],
  });
}

async function shot(page, name) {
  await sleep(250);
  const file = join(outDir, name);
  await page.screenshot({ path: file, animations: 'disabled' });
  return file;
}

async function captureRange(context, rangeUrl, log) {
  const files = {};
  const pages = {};

  const home = await context.newPage();
  await home.goto(`${rangeUrl}/`, { waitUntil: 'load' });
  await home.locator('.level-card').first().waitFor({ state: 'visible', timeout: 10000 });
  await waitFor(
    async () => !(await home.locator('#server-status').innerText()).includes('检查中'),
    8000,
    200,
    'range home health text',
  );
  files.rangeHome = await shot(home, 'range-home.png');
  pages.home = home;

  const login = await context.newPage();
  await login.goto(`${rangeUrl}/login`, { waitUntil: 'load' });
  await login.locator('#login-form').waitFor({ state: 'visible', timeout: 10000 });
  await login.locator('#login-form button[type=submit]').click();
  await waitFor(
    async () => (await login.locator('#login-result').innerText()).includes('"ok"'),
    8000,
    200,
    'login result JSON',
  );
  files.rangeLogin = await shot(login, 'range-login.png');
  pages.login = login;
  const loginSpots = await login.evaluate(() => {
    const pct = (el) => {
      const b = el.getBoundingClientRect();
      return {
        left: (b.left / innerWidth) * 100,
        top: (b.top / innerHeight) * 100,
        width: (b.width / innerWidth) * 100,
        height: (b.height / innerHeight) * 100,
      };
    };
    return {
      encryptCard: pct(document.querySelectorAll('.fn-card')[0]),
      resultBox: pct(document.querySelector('#login-result').closest('.card')),
    };
  });

  const lab = await context.newPage();
  await lab.goto(`${rangeUrl}/lab/01`, { waitUntil: 'load' });
  await lab.locator('.lab-hero, main h2, main h1').first().waitFor({ state: 'visible', timeout: 10000 });
  files.lab01 = await shot(lab, 'lab-01.png');
  await lab.close();

  const vault = await context.newPage();
  await vault.goto(`${rangeUrl}/vault`, { waitUntil: 'load' });
  await vault.locator('main h2, main h1').first().waitFor({ state: 'visible', timeout: 10000 });
  files.rangeVault = await shot(vault, 'range-vault.png');
  await vault.close();

  const strict = await context.newPage();
  await strict.goto(`${rangeUrl}/strict`, { waitUntil: 'load' });
  await strict.locator('main h2, main h1').first().waitFor({ state: 'visible', timeout: 10000 });
  files.rangeStrict = await shot(strict, 'range-strict.png');
  await strict.close();

  log('range page screenshots saved');
  return { files, loginPage: pages.login, spots: { login: loginSpots } };
}

async function captureConsole(context, relayWs, relayHttp, log) {
  const files = {};
  const sw = await waitForServiceWorker(context, 20000);
  const extensionId = new URL(sw.url()).host;
  const appPage = await openExtensionConsole(context, extensionId);
  await configureRelay(appPage, relayWs, TOKEN, waitFor);
  await waitFor(
    async () => (await appPage.locator('.p-toast-message').count()) === 0,
    10000,
    250,
    'toast dismissed before dialog shot',
  ).catch(() => {});

  await appPage.getByRole('tab', { name: /函数注册/ }).click();
  await appPage.getByRole('button', { name: '新增注册' }).waitFor({ state: 'visible', timeout: 8000 });

  const first = REGISTRATIONS[0];
  await appPage.getByRole('button', { name: '新增注册' }).click();
  const dialog = appPage.locator('.p-dialog');
  await dialog.waitFor({ state: 'visible', timeout: 8000 });
  await dialog.locator('#reg-name').fill(first.name);
  await dialog.locator('#reg-pattern').fill(first.pattern);
  await dialog.locator('#reg-path').fill(first.path);
  if (first.description) await dialog.locator('#reg-desc').fill(first.description);
  files.extDialog = await shot(appPage, 'ext-dialog.png');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 10000 });
  for (const reg of REGISTRATIONS.slice(1)) {
    await addRegistration(appPage, reg);
  }
  await waitFor(
    async () => {
      const res = await httpJson(`${relayHttp}/api/v1/agents`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      if (res.status !== 200 || !Array.isArray(res.body.agents) || res.body.agents.length === 0) {
        return false;
      }
      const names = new Set(res.body.agents.flatMap((a) => (a.functions || []).map((f) => f.name)));
      return EXPECTED_FUNCTIONS.every((name) => names.has(name));
    },
    20000,
    300,
    'relay lists all agent functions',
  );
  log(`${REGISTRATIONS.length} registrations created via dialog UI`);
  return { files, appPage };
}

function runSdkDemo(relayHttp) {
  const outPath = join(outDir, 'sdk_demo.json');
  const run = spawnSync(
    'uv',
    [
      'run',
      '--project',
      sdkDir,
      'python',
      join(__dirname, 'sdk_demo.py'),
      relayHttp,
      TOKEN,
      outPath,
    ],
    { cwd: repoRoot, encoding: 'utf8', timeout: 120000, env: { ...process.env } },
  );
  if (run.status !== 0) {
    throw new Error(`SDK demo failed (exit=${run.status}): ${run.stdout}\n${run.stderr}`);
  }
  return { outPath, data: JSON.parse(readFileSync(outPath, 'utf8')) };
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  mkdirSync(logDir, { recursive: true });
  const log = createLogger(join(logDir, 'capture.log'));
  rmSync(profileDir, { recursive: true, force: true });

  if (!existsSync(join(distDir, 'manifest.json')) || !existsSync(join(distDir, 'background.js'))) {
    throw new Error('src/extension/dist 不完整，请先执行 pnpm --dir src/extension build');
  }
  const relayBin = findRelayBinary(repoRoot);
  const chromePath = findChrome();
  const rangePort = await freePort();
  const relayPort = await freePort();
  const rangeUrl = `http://127.0.0.1:${rangePort}`;
  const relayHttp = `http://127.0.0.1:${relayPort}`;
  const relayWs = `ws://127.0.0.1:${relayPort}/ws/agent`;
  log(`relay=${relayBin} chrome=${chromePath} range=${rangeUrl} relayPort=${relayPort}`);

  let relayProcess = null;
  let rangeProcess = null;
  let context = null;
  let exitCode = 1;
  try {
    rangeProcess = startRangeServer({
      repoRoot,
      port: rangePort,
      logFile: join(logDir, 'capture-range.log'),
      log,
    });
    relayProcess = startRelay({
      bin: relayBin,
      port: relayPort,
      token: TOKEN,
      logFile: join(logDir, 'capture-relay.log'),
      log,
    });
    await waitFor(
      async () => {
        const res = await httpJson(`${rangeUrl}/api/health`);
        return res.status === 200 && res.body.status === 'ok';
      },
      20000,
      250,
      'range health',
    );
    await waitFor(
      async () => {
        const res = await httpJson(`${relayHttp}/health`);
        return res.status === 200 && res.body.status === 'ok';
      },
      10000,
      200,
      'relay health',
    );
    context = await launchPromoContext(chromePath);
    const range = await captureRange(context, rangeUrl, log);
    const consoleShot = await captureConsole(context, relayWs, relayHttp, log);
    const sdk = runSdkDemo(relayHttp);
    log(`sdk demo ok: single=${sdk.data.single}`);

    const appPage = consoleShot.appPage;
    await appPage.getByRole('tab', { name: /调用记录/ }).click();
    const logBody = appPage.locator('.p-datatable-tbody:visible');
    await waitFor(
      async () => (await logBody.locator('tr').count()) > 0,
      8000,
      300,
      'invoke logs visible',
    );
    await waitFor(
      async () => (await appPage.locator('.p-toast-message').count()) === 0,
      10000,
      250,
      'toast dismissed before log shot',
    ).catch(() => {});
    consoleShot.files.extLogs = await shot(appPage, 'ext-logs.png');
    const consoleSpots = await appPage.evaluate(() => {
      const pct = (el) => {
        const b = el.getBoundingClientRect();
        return {
          left: (b.left / innerWidth) * 100,
          top: (b.top / innerHeight) * 100,
          width: (b.width / innerWidth) * 100,
          height: (b.height / innerHeight) * 100,
        };
      };
      const visibleRows = [...document.querySelectorAll('.p-datatable-tbody tr')].filter(
        (tr) => tr.offsetParent !== null,
      );
      const failedRow = visibleRows.find((tr) => tr.textContent.includes('失败'));
      return { failedLogRow: failedRow ? pct(failedRow) : null };
    });
    await appPage.getByRole('tab', { name: /函数注册/ }).click();
    consoleShot.files.extRegistrations = await shot(appPage, 'ext-registrations.png');
    const regSpots = await appPage.evaluate(() => {
      const pct = (el) => {
        const b = el.getBoundingClientRect();
        return {
          left: (b.left / innerWidth) * 100,
          top: (b.top / innerHeight) * 100,
          width: (b.width / innerWidth) * 100,
          height: (b.height / innerHeight) * 100,
        };
      };
      const rows = [...document.querySelectorAll('.p-datatable-tbody tr')].filter(
        (tr) => tr.offsetParent !== null,
      );
      const first = rows.find((tr) => tr.textContent.includes('rangeEncrypt'));
      return { firstRegRow: first ? pct(first) : null };
    });
    await appPage.getByRole('tab', { name: /连接设置/ }).click();
    consoleShot.files.extSettings = await shot(appPage, 'ext-settings.png');

    const manifest = {
      capturedAt: new Date().toISOString(),
      viewport: VIEWPORT,
      scale: SCALE,
      files: { ...range.files, ...consoleShot.files },
      spots: { ...range.spots, ...consoleSpots, ...regSpots },
      sdkDemo: sdk.data,
    };
    writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    log('CAPTURE_OK');
    exitCode = 0;
  } catch (err) {
    log(`CAPTURE_FAIL: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  } finally {
    try {
      if (context) await context.close();
    } catch (err) {
      log(`close context error: ${err}`);
    }
    await stopChild(relayProcess);
    await stopChild(rangeProcess);
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
