import { chromium } from 'playwright-core';

export async function launchChromeContext({ chromePath, profileDir, distDir }) {
  return chromium.launchPersistentContext(profileDir, {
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
}

export async function waitForServiceWorker(context, timeoutMs) {
  const existing = context.serviceWorkers().find((w) => w.url().includes('background.js'));
  if (existing) return existing;
  return context.waitForEvent('serviceworker', {
    timeout: timeoutMs,
    predicate: (w) => w.url().includes('background.js'),
  });
}

export async function openExtensionConsole(context, extensionId) {
  const appPage = await context.newPage();
  await appPage.goto(`chrome-extension://${extensionId}/app.html`, { waitUntil: 'load' });
  await appPage.locator('.topbar').waitFor({ state: 'visible', timeout: 10000 });
  return appPage;
}

export async function configureRelay(appPage, relayWs, token, waitFor) {
  await appPage.getByRole('tab', { name: /连接设置/ }).click();
  await appPage.locator('#set-relay').waitFor({ state: 'visible', timeout: 8000 });
  await appPage.locator('#set-relay').fill(relayWs);
  await appPage.locator('#set-token').fill(token);
  await appPage.getByRole('button', { name: '保存并重连' }).click();
  await waitFor(
    async () => (await appPage.getByText('已连接 relay').count()) > 0,
    20000,
    300,
    'extension connected status',
  );
}

export async function addRegistration(appPage, reg) {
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
