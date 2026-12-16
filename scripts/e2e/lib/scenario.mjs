export const REGISTRATIONS = [
  {
    name: 'rangeEncrypt',
    mode: 'path',
    pattern: 'http://127.0.0.1/login*',
    path: 'AppCrypto.encrypt',
    description: '同步编码（this 绑定）',
  },
  {
    name: 'rangeEncryptAsync',
    mode: 'expression',
    pattern: 'http://127.0.0.1/login*',
    code: 'async (data) => window.AppCrypto.encodeAsync(data)',
    description: '异步编码（表达式）',
  },
  {
    name: 'rangeCheckedDiv',
    mode: 'path',
    pattern: 'http://127.0.0.1/login*',
    path: 'AppCrypto.checkedDiv',
    description: 'x=0 抛错，用于批量失败隔离',
  },
  {
    name: 'rangeRejectAsync',
    mode: 'path',
    pattern: 'http://127.0.0.1/login*',
    path: 'AppCrypto.rejectAsync',
    description: '异步拒绝 → PAGE_ERROR',
  },
  {
    name: 'rangeDelay',
    mode: 'path',
    pattern: 'http://127.0.0.1/login*',
    path: 'AppCrypto.delay',
    description: '延迟返回，用于超时',
  },
  {
    name: 'rangeSerialize',
    mode: 'path',
    pattern: 'http://127.0.0.1/login*',
    path: 'RangeValues.serialize',
    description: '序列化边界',
  },
  {
    name: 'authLogin',
    mode: 'path',
    pattern: 'http://127.0.0.1/login*',
    path: 'AppAuth.login',
    description: '后端交互：加密登录',
  },
  {
    name: 'authMe',
    mode: 'path',
    pattern: 'http://127.0.0.1/login*',
    path: 'AppAuth.me',
    description: '后端交互：查询会话',
  },
  {
    name: 'checkoutSubmit',
    mode: 'path',
    pattern: 'http://127.0.0.1/checkout*',
    path: 'CheckoutCrypto.submitOrder',
    description: '后端交互：签名下单',
  },
  {
    name: 'strictTag',
    mode: 'path',
    pattern: 'http://127.0.0.1/strict',
    path: 'StrictCrypto.tag',
    description: '严格 CSP 页 path 可用',
  },
  {
    name: 'strictExpr',
    mode: 'expression',
    pattern: 'http://127.0.0.1/strict',
    code: '(a, b) => a + b',
    description: '严格 CSP 页 expression 应被拒',
  },
  {
    name: 'frameWhere',
    mode: 'path',
    pattern: 'http://127.0.0.1/frame',
    path: 'RangeFrame.where',
    description: '顶层 frame 函数',
  },
  {
    name: 'frameChildOnly',
    mode: 'path',
    pattern: 'http://127.0.0.1/frame',
    path: 'RangeFrame.childOnly',
    description: '仅 iframe 子页定义',
  },
  {
    name: 'tabActive',
    mode: 'path',
    pattern: 'http://127.0.0.1/tabs-active*',
    path: 'RangeTabs.identify',
    description: '活动标签页优先 / tab_id 覆盖',
  },
  {
    name: 'tabOrder',
    mode: 'path',
    pattern: 'http://127.0.0.1/tabs-order*',
    path: 'RangeTabs.identify',
    description: '非活动标签页按 lastAccessed 选择',
  },
  {
    name: 'vaultRsa',
    mode: 'path',
    pattern: 'http://127.0.0.1/vault*',
    path: '__jsrpcTarget.rsaPassword',
    description: '闭包 RSA 加密（需先挂载组件实例）',
  },
  {
    name: 'vaultLogin',
    mode: 'path',
    pattern: 'http://127.0.0.1/vault*',
    path: '__jsrpcTarget.submitLogin',
    description: '闭包内读取表单并 POST /api/vault/login',
  },
];

export const EXPECTED_FUNCTIONS = REGISTRATIONS.map((reg) => reg.name);

async function openPage(context, url, readyCheck, label, arg) {
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  const ready = await page.evaluate(readyCheck, arg);
  if (!ready) throw new Error(`靶场页面未正确加载 (${label}): ${url}`);
  return page;
}

export async function openScenarioPages(context, rangeUrl, log) {
  const pages = {};
  pages.login = await openPage(
    context,
    `${rangeUrl}/login`,
    () =>
      typeof window.AppCrypto?.encrypt === 'function' &&
      typeof window.AppCrypto?.encodeAsync === 'function' &&
      typeof window.AppAuth?.login === 'function' &&
      typeof window.RangeValues?.serialize === 'function',
    'login',
  );
  pages.checkout = await openPage(
    context,
    `${rangeUrl}/checkout`,
    () => typeof window.CheckoutCrypto?.submitOrder === 'function',
    'checkout',
  );
  pages.strict = await openPage(
    context,
    `${rangeUrl}/strict`,
    () => typeof window.StrictCrypto?.tag === 'function' && window.StrictCrypto.evalBlocked === true,
    'strict',
  );
  pages.frame = await openPage(
    context,
    `${rangeUrl}/frame`,
    () =>
      typeof window.RangeFrame?.where === 'function' &&
      window.RangeFrame.where() === 'top' &&
      typeof window.RangeFrame.childOnly === 'undefined',
    'frame',
  );
  const childFrame = pages.frame.frames().find((frame) => frame.url().includes('/frame-child'));
  if (!childFrame) throw new Error('iframe 子 frame 未加载');
  const childReady = await childFrame.evaluate(
    () =>
      typeof window.RangeFrame?.childOnly === 'function' &&
      window.RangeFrame.childOnly() === 'child-only' &&
      window.RangeFrame.where() === 'child',
  );
  if (!childReady) throw new Error('iframe 子 frame 未正确暴露 RangeFrame.childOnly');

  pages.vault = await openPage(
    context,
    `${rangeUrl}/vault`,
    () =>
      typeof window.VaultCrypto === 'undefined' &&
      typeof window.rsaPassword === 'undefined' &&
      typeof window.__jsrpcTarget === 'undefined' &&
      typeof window.__component === 'undefined' &&
      typeof document.querySelector('#vault-app')?.__component?.rsaPassword === 'function' &&
      typeof document.querySelector('#vault-app')?.__component?.submitLogin === 'function',
    'vault',
  );
  await pages.vault.evaluate(() => {
    window.__jsrpcTarget = document.querySelector('#vault-app').__component;
  });
  const vaultReady = await pages.vault.evaluate(
    () =>
      typeof window.__jsrpcTarget?.rsaPassword === 'function' &&
      typeof window.__jsrpcTarget?.submitLogin === 'function',
  );
  if (!vaultReady) throw new Error('vault 组件实例挂载失败');

  for (const [slot, route] of [
    ['red', 'tabs-active'],
    ['blue', 'tabs-active'],
    ['green', 'tabs-order'],
    ['yellow', 'tabs-order'],
  ]) {
    pages[`${route}:${slot}`] = await openPage(
      context,
      `${rangeUrl}/${route}?slot=${slot}`,
      (expected) => window.RangeTabs?.identify?.() === expected,
      `${route}:${slot}`,
      `tab:${slot}`,
    );
  }
  log('range pages loaded and preconditions verified (CSP blocked eval, iframe child-only, tabs, vault closure mounted)');
  return pages;
}
