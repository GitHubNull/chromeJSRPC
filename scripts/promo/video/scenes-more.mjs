import { ICONS, easeOut, esc, fadeIn, fadeUp, prog, typeLine } from './ui.mjs';
import { applySpot, termCard } from './scenes.mjs';

/* ---------------- demo ---------------- */
export function buildDemo(ctx, scene) {
  const sdk = ctx.sdk;
  const portrait = ctx.layout === 'portrait';
  const singleLines = `
    <div class="tline"><span class="t-prompt">&gt;&gt;&gt; </span><span class="t-cmd" data-cmd1></span></div>
    <div class="tline t-out" data-out1></div>
    <div class="tline t-ok" data-ok1>✓ 与页面函数输出逐字节一致</div>`;
  const batchLines = `
    <div class="tline"><span class="t-prompt">&gt;&gt;&gt; </span><span class="t-cmd">items = [[10], [0], [5]]</span></div>
    <div class="tline"><span class="t-prompt">&gt;&gt;&gt; </span><span class="t-cmd" data-cmd2></span></div>
    <div class="tline"><span class="t-prompt">&gt;&gt;&gt; </span><span class="t-cmd" data-cmd3></span></div>
    <div class="tline t-out" data-out3></div>
    <div class="tline t-ok" data-ok2>✓ 单条失败不影响其它项 · 批量一次往返</div>`;
  const el = document.createElement('div');
  el.className = 'scene scene-demo';
  el.innerHTML = `
    <div class="demo-head">
      <div>
        <div class="kicker" data-kicker>真实运行</div>
        <h2 class="h2" data-title>从注册到调用，<span class="amber">全程真实</span></h2>
      </div>
      <div class="demo-stack-tags" data-tags>Rust relay · Python SDK · Chrome 扩展 · Flask 靶场</div>
    </div>
    <div class="demo-shots">
      <figure class="demo-shot" data-shot>
        <figcaption class="shot-cap"><span class="step-no">1</span> 目标页面 · 靶场 /login</figcaption>
        <div class="shot-frame"><img src="/assets/range-login.png"><div class="spot shot-1-spot" data-spot1></div></div>
      </figure>
      <figure class="demo-shot" data-shot>
        <figcaption class="shot-cap"><span class="step-no">2</span> 扩展控制台 · 注册页面函数</figcaption>
        <div class="shot-frame">
          <img src="/assets/ext-dialog.png" data-console-a>
          <img src="/assets/ext-registrations.png" data-console-b style="opacity:0">
          <div class="spot shot-2-spot" data-spot2></div>
        </div>
      </figure>
      <figure class="demo-shot demo-shot-logs" data-shot>
        <figcaption class="shot-cap"><span class="step-no">3</span> 调用记录 · 真实请求与结果</figcaption>
        <div class="shot-frame"><img src="/assets/ext-logs.png"><div class="spot shot-3-spot" data-spot3></div></div>
      </figure>
    </div>
    <div class="demo-terms">
      ${termCard('python · 单条调用', singleLines, 'demo-term demo-term-single')}
      ${portrait ? '' : termCard('python · 批量 & 失败隔离', batchLines, 'demo-term demo-term-batch')}
    </div>`;
  if (portrait) {
    const bodies = el.querySelector('.demo-term-single .term-body');
    const second = document.createElement('div');
    second.className = 'term-body term-body-alt';
    second.innerHTML = batchLines;
    second.style.opacity = '0';
    bodies.parentElement.appendChild(second);
  }
  const q = (sel) => el.querySelector(sel);
  const kicker = q('[data-kicker]');
  const title = q('[data-title]');
  const tags = q('[data-tags]');
  const shots = [...el.querySelectorAll('[data-shot]')];
  const spot1 = q('[data-spot1]');
  const spot2 = q('[data-spot2]');
  const spot3 = q('[data-spot3]');
  const consoleB = q('[data-console-b]');
  const termSingle = q('.demo-term-single');
  const termBatch = portrait ? null : q('.demo-term-batch');
  const altBody = portrait ? q('.term-body-alt') : null;
  const singleBody = q('.demo-term-single .term-body:not(.term-body-alt)');
  const ref = (sel) => el.querySelector(sel);
  const cmd1 = ref('[data-cmd1]');
  const out1 = ref('[data-out1]');
  const ok1 = ref('[data-ok1]');
  const cmd2 = ref('[data-cmd2]');
  const cmd3 = ref('[data-cmd3]');
  const out3 = ref('[data-out3]');
  const ok2 = ref('[data-ok2]');
  const cmdA = `client.call("rangeEncrypt", "hello", "k1")`;
  const cmdB = `raw = client.batch("rangeCheckedDiv", items, raise_on_error=False)`;
  const cmdC = `[(o.ok, o.value if o.ok else o.error.code) for o in raw]`;
  const batchOut = `[${sdk.isolation
    .map((o) => (o.ok ? `(True, ${o.value})` : `(False, '${o.error.code}')`))
    .join(', ')}]`;
  const spots = ctx.manifest?.spots || {};
  applySpot(spot1, spots.login?.encryptCard);
  applySpot(spot2, spots.firstRegRow);
  applySpot(spot3, spots.failedLogRow);
  const pulse = (t, phase) => 0.72 + 0.28 * Math.sin(t * 3.1 + phase);
  const crossAt = () => (scene.lines[0]?.start ?? scene.start) + 2.1;
  return {
    el,
    update(t) {
      const [L0, L1, L2] = scene.lines;
      const s = scene.start;
      fadeIn(kicker, t, s + 0.05, 0.45);
      fadeUp(title, t, s + 0.12, 0.6, 24);
      fadeIn(tags, t, s + 0.45, 0.5);
      shots.forEach((sh, i) => fadeUp(sh, t, s + 0.35 + i * 0.14, 0.55, 26));
      spot1.style.opacity = String(easeOut(prog(t, s + 1.0, 0.4)) * pulse(t, 0));
      const ct = crossAt();
      const cross = easeOut(prog(t, ct, 0.5));
      consoleB.style.opacity = String(cross);
      spot2.style.opacity = String(easeOut(prog(t, ct + 0.25, 0.4)) * pulse(t, 1.4));
      spot3.style.opacity = String(easeOut(prog(t, s + 1.3, 0.4)) * pulse(t, 2.6));

      fadeUp(termSingle, t, s + 0.9, 0.55, 22);
      typeLine(cmd1, cmdA, t, L0.start + 2.2, 40);
      const out1At = L1.start + 0.15;
      fadeUp(out1, t, out1At, 0.3, 8);
      if (t >= out1At) out1.textContent = `'${sdk.single}'`;
      fadeIn(ok1, t, out1At + 0.4, 0.4);

      if (portrait) {
        if (t >= L1.start) {
          const swap = easeOut(prog(t, L1.start + 0.05, 0.35));
          singleBody.style.opacity = String(1 - swap);
          altBody.style.opacity = String(swap);
        } else {
          singleBody.style.opacity = '1';
          altBody.style.opacity = '0';
        }
        const bStart = L1.start + 0.25;
        typeLine(cmd2, cmdB, t, bStart, 60);
        typeLine(cmd3, cmdC, t, bStart + 1.35, 66);
        const o3At = bStart + 2.2;
        fadeUp(out3, t, o3At, 0.3, 8);
        if (t >= o3At) out3.textContent = batchOut;
        fadeIn(ok2, t, o3At + 0.35, 0.4);
      } else {
        fadeUp(termBatch, t, s + 1.05, 0.55, 22);
        typeLine(cmd2, cmdB, t, L2.start + 0.1, 60);
        typeLine(cmd3, cmdC, t, L2.start + 1.35, 66);
        const o3At = L2.start + 2.25;
        fadeUp(out3, t, o3At, 0.3, 8);
        if (t >= o3At) out3.textContent = batchOut;
        fadeIn(ok2, t, o3At + 0.35, 0.4);
      }
    },
  };
}

/* ---------------- features ---------------- */
export function buildFeatures(ctx, scene) {
  const tiles = [
    { icon: ICONS.code, cls: 'amber', title: 'path 注册', desc: '按点分路径取函数，免 eval，兼容严格 CSP，保留 this 绑定。', chip: 'AppCrypto.encrypt' },
    { icon: ICONS.braces, cls: 'blue', title: 'expression 模式', desc: '函数表达式灵活组合，支持 async 与 Promise。', chip: 'async (data) => ...' },
    { icon: ICONS.stack, cls: 'green', title: '批量一次往返', desc: 'items 数组在一次 HTTP 请求里逐项执行、一次性返回。', chip: 'items: 50 → results: 50' },
    { icon: ICONS.shield, cls: 'amber', title: '失败隔离 & 超时', desc: '单项失败不影响其它项，TIMEOUT / PAGE_ERROR 语义明确。', chip: 'PAGE_ERROR · TIMEOUT' },
    { icon: ICONS.layers, cls: 'blue', title: '复杂页面应对', desc: '多标签页选择、严格 CSP、闭包 RSA 与序列化边界都有覆盖。', chip: 'tabs · CSP · vault' },
    { icon: ICONS.target, cls: 'green', title: '15 关闯关靶场', desc: '4 章 15 关，自带 Flask 后端，从入门到实战。', chip: 'L01 … L15' },
  ];
  const el = document.createElement('div');
  el.className = 'scene scene-features';
  el.innerHTML = `
    <div class="feat-head">
      <div class="kicker" data-kicker>能力清单</div>
      <h2 class="h2" data-title>不止能用，<span class="amber">还很好用</span></h2>
    </div>
    <div class="feat-grid">
      ${tiles
        .map(
          (f) => `<div class="card feat-tile" data-tile>
            <div class="feat-ico ${f.cls}">${f.icon}</div>
            <h3>${f.title}</h3>
            <p>${f.desc}</p>
            <div class="feat-chip">${esc(f.chip)}</div>
          </div>`,
        )
        .join('')}
    </div>
    <div class="feat-foot" data-foot>
      <span class="pill pill-amber">Python SDK</span>
      <span class="pill pill-blue">Rust Relay</span>
      <span class="pill pill-green">Chrome 扩展</span>
      <span class="pill">15 关靶场</span>
      <span>全部开源 · MIT License</span>
    </div>`;
  const q = (sel) => el.querySelector(sel);
  const kicker = q('[data-kicker]');
  const title = q('[data-title]');
  const foot = q('[data-foot]');
  const tileEls = [...el.querySelectorAll('[data-tile]')];
  return {
    el,
    update(t) {
      const [L0, L1, L2] = scene.lines;
      fadeIn(kicker, t, scene.start + 0.05, 0.45);
      fadeUp(title, t, scene.start + 0.12, 0.6, 24);
      const d0 = L0.end - L0.start;
      fadeUp(tileEls[0], t, L0.start + d0 * 0.42, 0.5, 26);
      fadeUp(tileEls[1], t, L0.start + d0 * 0.72, 0.5, 26);
      fadeUp(tileEls[2], t, L1.start + 0.15, 0.5, 26);
      fadeUp(tileEls[3], t, L1.start + 1.15, 0.5, 26);
      fadeUp(tileEls[4], t, L1.start + 2.5, 0.5, 26);
      fadeUp(tileEls[5], t, L2.start + 0.15, 0.5, 26);
      fadeUp(foot, t, L2.start + 1.35, 0.5, 16);
    },
  };
}

/* ---------------- outro ---------------- */
export function buildOutro(ctx, scene) {
  const el = document.createElement('div');
  el.className = 'scene scene-outro';
  el.innerHTML = `
    <div class="outro-brand" data-brand>
      <div class="brand-mark">${ICONS.code}</div>
      <div class="outro-name">chromeJSRPC</div>
    </div>
    <div class="outro-tag" data-tag>远程调用网页 JS 函数 · 把加密 / 签名 / 编码变成 HTTP 接口</div>
    <div class="outro-chips" data-chips>
      <div class="outro-chip">${ICONS.code}<span>path 免 eval · 兼容严格 CSP</span></div>
      <div class="outro-chip blue">${ICONS.stack}<span>批量一次往返</span></div>
      <div class="outro-chip green">${ICONS.shield}<span>失败隔离 · 超时语义</span></div>
      <div class="outro-chip blue">${ICONS.layers}<span>多标签 · 严格 CSP · 闭包 RSA</span></div>
    </div>
    <div class="card outro-github" data-github>
      ${ICONS.github}
      <div class="outro-repo">
        <b>GitHubNull / chromeJSRPC</b>
        <span>github.com/GitHubNull/chromeJSRPC</span>
      </div>
    </div>
    <div class="outro-pills" data-pills>
      <span class="pill pill-amber">MIT License</span>
      <span class="pill pill-blue">Python SDK · Rust Relay · Chrome 扩展</span>
      <span class="pill pill-green">4 章 15 关靶场</span>
    </div>
    <div class="outro-disclaimer" data-disclaimer>⚠ 仅限已授权的测试目标与合法用途</div>
    <div class="outro-foot" data-foot>OPEN SOURCE · MIT LICENSE · GITHUBNULL</div>`;
  const q = (sel) => el.querySelector(sel);
  const brand = q('[data-brand]');
  const tag = q('[data-tag]');
  const chipEls = [...el.querySelectorAll('.outro-chip')];
  const github = q('[data-github]');
  const pills = q('[data-pills]');
  const disclaimer = q('[data-disclaimer]');
  const foot = q('[data-foot]');
  return {
    el,
    update(t) {
      const [L0, L1] = scene.lines;
      const s = scene.start;
      fadeUp(brand, t, s + 0.08, 0.65, 30);
      fadeIn(tag, t, s + 0.5, 0.5);
      chipEls.forEach((c, i) => fadeUp(c, t, s + 0.75 + i * 0.1, 0.45, 18));
      fadeUp(github, t, s + 1.15, 0.55, 24);
      fadeIn(pills, t, s + 1.45, 0.5);
      fadeIn(foot, t, s + 1.7, 0.5);
      fadeUp(disclaimer, t, L1 ? L1.start + 0.15 : s + 2.0, 0.5, 16);
    },
  };
}
