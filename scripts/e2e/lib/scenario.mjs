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

export async function verifyLabs(context, rangeUrl, log) {
  for (let n = 1; n <= 15; n += 1) {
    const res = await fetch(`${rangeUrl}/lab/${String(n).padStart(2, '0')}`);
    if (res.status !== 200) throw new Error(`关卡页 /lab/${n} 返回 ${res.status}`);
  }
  const notFound = await fetch(`${rangeUrl}/lab/16`);
  if (notFound.status !== 404) throw new Error(`/lab/16 应返回 404，实际 ${notFound.status}`);

  const index = await context.newPage();
  await index.goto(`${rangeUrl}/`, { waitUntil: 'load' });
  const cards = await index.locator('.level-card[data-level]').count();
  if (cards !== 15) throw new Error(`关卡地图应有 15 张关卡卡，实际 ${cards}`);
  const chapters = await index.locator('[data-chapter]').count();
  if (chapters !== 4) throw new Error(`关卡地图应有 4 个章节，实际 ${chapters}`);
  const initial = await index.locator('.progress-panel [data-progress-summary]').innerText();
  if (!initial.includes('已完成 0 / 15')) throw new Error(`初始进度异常: ${initial}`);

  const lab = await context.newPage();
  await lab.goto(`${rangeUrl}/lab/01`, { waitUntil: 'load' });
  await lab.locator('[data-lab-toggle="1"]').click();
  const toggleText = await lab.locator('[data-lab-toggle="1"]').innerText();
  if (!toggleText.includes('已通关')) throw new Error(`标记通关后按钮文案异常: ${toggleText}`);
  await lab.locator('details.reveal.answer summary').click();
  const codeBlocks = await lab.locator('.code-block').count();
  if (codeBlocks === 0) throw new Error('关卡页代码块未生成');
  const lineNos = await lab.locator('.code-block .line-no').count();
  if (lineNos === 0) throw new Error('代码块缺少行号');
  const langLabel = (await lab.locator('.code-block .code-lang').first().innerText()).trim();
  if (!langLabel) throw new Error('代码块缺少语言标签');
  const copyLabel = await lab.locator('.code-block .copy-btn').first().innerText();
  if (!copyLabel.includes('复制')) throw new Error(`代码块复制按钮异常: ${copyLabel}`);
  const tokenCount = await lab.locator('.code-block span[class^="hl-"]').count();
  if (tokenCount === 0) throw new Error('代码块未产生语法高亮 token');

  await index.reload({ waitUntil: 'load' });
  const progressText = await index.locator('.progress-panel [data-progress-summary]').innerText();
  if (!progressText.includes('已完成 1 / 15')) throw new Error(`关卡地图进度未更新: ${progressText}`);
  const chapter1 = (await index.locator('[data-chapter-progress="1"]').innerText()).trim();
  if (!chapter1.startsWith('1 / 5')) throw new Error(`第 1 章进度异常: ${chapter1}`);
  const done = await index
    .locator('.level-card[data-level="1"]')
    .evaluate((el) => el.classList.contains('is-done'));
  if (!done) throw new Error('关卡卡片未切换到已完成态');

  await index.locator('[data-progress-reset]').click();
  const afterReset = await index.locator('.progress-panel [data-progress-summary]').innerText();
  if (!afterReset.includes('已完成 0 / 15')) throw new Error(`重置进度后异常: ${afterReset}`);
  await lab.close();
  await index.close();
  log('graded labs verified (15 lab pages, 4 chapters, code highlighting/lines/copy, progress toggle & reset)');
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
