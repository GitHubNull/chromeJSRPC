import {
  ICONS,
  browserMock,
  centerOf,
  clamp01,
  easeOut,
  esc,
  fadeIn,
  fadeUp,
  prog,
  scaleIn,
  slideX,
  travelAlong,
  typeLine,
} from './ui.mjs';

const dotsBar = '<span class="browser-dots"><i></i><i></i><i></i></span>';

export function applySpot(el, rect) {
  if (!el || !rect) return;
  el.style.left = `${rect.left}%`;
  el.style.top = `${rect.top}%`;
  el.style.width = `${rect.width}%`;
  el.style.height = `${rect.height}%`;
}

export function termCard(title, bodyHtml, cls = '') {
  return `<div class="term ${cls}">
    <div class="term-bar">${dotsBar}<span class="term-title">${esc(title)}</span></div>
    <div class="term-body">${bodyHtml}</div>
  </div>`;
}

/* ---------------- hook ---------------- */
export function buildHook(ctx, scene) {
  const el = document.createElement('div');
  el.className = 'scene scene-hook';
  el.innerHTML = `
    <div class="hook-head">
      <div class="kicker" data-kicker>chromeJSRPC · 远程调用网页 JS 函数</div>
      <h1 class="h1">
        <span class="hook-line" data-l1>网页里的<span class="amber">加密函数</span>，</span><br>
        <span class="hook-line" data-l2>可以直接用 <span class="blue">Python</span> 调吗？</span>
      </h1>
    </div>
    <div class="hook-panels">
      <div class="hook-browser">
        ${browserMock({
          url: 'http://127.0.0.1:8787/login',
          img: '/assets/range-login.png',
          bodyHtml:
            '<div class="spot hook-spot" data-spot></div><div class="spot-label hook-spot-label" data-label>AppCrypto.encrypt · 页面里的加密函数</div>',
        })}
      </div>
      <div class="hook-term">
        ${termCard(
          'python · chrome_jsrpc SDK',
          `<div class="tline"><span class="t-prompt">&gt;&gt;&gt; </span><span class="t-cmd" data-cmd></span></div>
           <div class="tline t-out" data-out></div>
           <div class="tline t-ok" data-ok>✓ 与页面函数输出逐字节一致</div>`,
          'hook-term-card',
        )}
      </div>
    </div>`;
  const q = (sel) => el.querySelector(sel);
  const [kicker, l1, l2, browser, term, spot, label, cmdEl, outEl, okEl] = [
    '[data-kicker]',
    '[data-l1]',
    '[data-l2]',
    '.hook-browser',
    '.hook-term',
    '[data-spot]',
    '[data-label]',
    '[data-cmd]',
    '[data-out]',
    '[data-ok]',
  ].map(q);
  const cmd = `client.call("rangeEncrypt", "hello", "k1")`;
  const result = `'${ctx.sdk.single}'`;
  const cardRect = ctx.manifest?.spots?.login?.encryptCard;
  applySpot(spot, cardRect);
  if (cardRect) {
    label.style.left = `${cardRect.left + 0.4}%`;
    label.style.top = `${cardRect.top + 0.5}%`;
  }
  return {
    el,
    update(t) {
      const s = scene.start;
      fadeIn(kicker, t, s + 0.05, 0.5);
      fadeUp(l1, t, s + 0.16, 0.6, 22);
      fadeUp(l2, t, s + 0.52, 0.6, 22);
      if (ctx.layout === 'portrait') {
        fadeUp(browser, t, s + 0.95, 0.6, 30);
        fadeUp(term, t, s + 1.3, 0.6, 30);
      } else {
        slideX(browser, t, s + 1.0, 0.7, -44);
        slideX(term, t, s + 1.3, 0.7, 44);
      }
      const sp = easeOut(prog(t, s + 1.7, 0.5));
      spot.style.opacity = String(sp * (0.72 + 0.28 * Math.sin((t - s) * 3.2)));
      fadeIn(label, t, s + 2.0, 0.4);
      typeLine(cmdEl, cmd, t, s + 1.65, 34);
      const outAt = s + 3.0;
      fadeUp(outEl, t, outAt, 0.35, 8);
      if (t >= outAt) outEl.textContent = result;
      fadeIn(okEl, t, s + 3.4, 0.4);
    },
  };
}

/* ---------------- pain ---------------- */
export function buildPain(ctx, scene) {
  const cards = [
    { no: '01', icon: ICONS.copy, title: '手抄算法', desc: '照着 JS 复刻逻辑，费时易错，边界情况一多就翻车。', stamp: '易错难维护' },
    { no: '02', icon: ICONS.refresh, title: '站点更新', desc: '加密逻辑一改版，复刻出来的代码全部返工。', stamp: '全部返工' },
    { no: '03', icon: ICONS.lock, title: '状态带不走', desc: 'Cookie、闭包、页面状态，离开浏览器根本拿不到。', stamp: '拿不到' },
  ];
  const el = document.createElement('div');
  el.className = 'scene scene-pain';
  el.innerHTML = `
    <div class="pain-head">
      <div class="kicker" data-kicker>痛点</div>
      <h2 class="h2" data-title>算法藏在页面里，<span class="muted">麻烦却在页面外</span></h2>
    </div>
    <div class="pain-grid">
      ${cards
        .map(
          (c) => `<div class="card pain-card" data-card>
            <div class="pain-no">${c.no}</div>
            <div class="pain-ico">${c.icon}</div>
            <h3>${c.title}</h3>
            <p>${c.desc}</p>
            <div class="stamp" data-stamp>${c.stamp}</div>
          </div>`,
        )
        .join('')}
    </div>`;
  const qa = (sel) => [...el.querySelectorAll(sel)];
  const [kicker, title] = [el.querySelector('[data-kicker]'), el.querySelector('[data-title]')];
  const cardEls = qa('[data-card]');
  const stampEls = qa('[data-stamp]');
  const stampIn = (node, t, at) => {
    const p = easeOut(prog(t, at, 0.42));
    node.style.opacity = String(p * 0.95);
    node.style.transform = `rotate(-7deg) scale(${(1.5 - 0.5 * p).toFixed(3)})`;
  };
  return {
    el,
    update(t) {
      const L0 = scene.lines[0];
      const L1 = scene.lines[1] || L0;
      const d0 = L0.end - L0.start;
      fadeIn(kicker, t, scene.start + 0.05, 0.45);
      fadeUp(title, t, scene.start + 0.15, 0.6, 26);
      fadeUp(cardEls[0], t, L0.start + 0.45, 0.6, 34);
      fadeUp(cardEls[1], t, L0.start + d0 * 0.48, 0.6, 34);
      fadeUp(cardEls[2], t, L1.start + 0.15, 0.6, 34);
      stampIn(stampEls[0], t, L0.start + d0 * 0.42);
      stampIn(stampEls[1], t, L0.start + d0 * 0.86);
      stampIn(stampEls[2], t, L1.start + (L1.end - L1.start) * 0.62);
    },
  };
}

/* ---------------- arch ---------------- */
export function buildArch(ctx, scene) {
  const nodes = [
    { icon: ICONS.terminal, cls: '', name: 'Python SDK', desc: '调用方 · chrome_jsrpc', code: 'client.call("rangeEncrypt", ...)' },
    { icon: ICONS.server, cls: 'blue', name: 'Rust Relay', desc: 'jsrpc-relay · axum + tokio', code: 'POST /api/v1/call' },
    { icon: ICONS.chrome, cls: 'green', name: 'Chrome 扩展', desc: 'MV3 · chromeJSRPC Bridge', code: 'chrome.scripting · MAIN world' },
    { icon: ICONS.page, cls: '', name: '目标页面', desc: '原始 JS 上下文', code: 'AppCrypto.encrypt(...)' },
  ];
  const links = ['HTTP POST<br>/api/v1/call', 'WebSocket<br>/ws/agent', 'MAIN world<br>executeScript'];
  const el = document.createElement('div');
  el.className = 'scene scene-arch';
  el.innerHTML = `
    <div class="arch-head">
      <div class="kicker" data-kicker>解决方案</div>
      <h2 class="h2 serif arch-title" data-title>不复制算法，<span class="amber">直接调用</span></h2>
      <div class="arch-sub" data-sub>Python SDK → HTTP → Rust Relay → WebSocket → Chrome 扩展 → 目标页面函数</div>
    </div>
    <div class="arch-diagram" data-diagram>
      <div class="arch-flow">
        ${nodes
          .map(
            (n, i) => `${i > 0 ? `<div class="arch-link" data-link><span class="arch-link-label">${links[i - 1]}</span><span class="arch-link-line"></span></div>` : ''}
              <div class="arch-node card" data-node>
                <div class="arch-node-ico ${n.cls}">${n.icon}</div>
                <div class="arch-node-name">${n.name}</div>
                <div class="arch-node-desc">${n.desc}</div>
                <div class="arch-node-code">${esc(n.code)}</div>
              </div>`,
          )
          .join('')}
      </div>
      <div class="arch-packet" data-req><div class="pkt-dot"></div></div>
      <div class="arch-packet resp" data-resp><div class="pkt-dot"></div></div>
      <div class="arch-ticker" data-ticker><span class="ticker-mark" data-ticker-mark>→</span><span data-ticker-text></span></div>
    </div>
    <div class="arch-batch" data-batch>
      <span class="pill pill-amber">批量 · items 数组</span>
      <span class="batch-dots"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
      <span class="pill pill-green">一次 HTTP 往返 · 逐项返回</span>
    </div>`;
  const q = (sel) => el.querySelector(sel);
  const kicker = q('[data-kicker]');
  const title = q('[data-title]');
  const sub = q('[data-sub]');
  const diagram = q('[data-diagram]');
  const nodeEls = [...el.querySelectorAll('[data-node]')];
  const linkEls = [...el.querySelectorAll('[data-link]')];
  const reqEl = q('[data-req]');
  const respEl = q('[data-resp]');
  const tickerEl = q('[data-ticker]');
  const tickerMark = q('[data-ticker-mark]');
  const tickerText = q('[data-ticker-text]');
  const batchEl = q('[data-batch]');
  const dots = [...el.querySelectorAll('.batch-dots i')];
  let centers = null;
  let lastTicker = '';
  const reqTicker = 'POST /api/v1/call · { function: "rangeEncrypt", args: ["hello", "k1"] }';
  const respTicker = `'${ctx.sdk.single}'`;
  const doneTicker = `'${ctx.sdk.single}' 已返回`;
  const setTicker = (t, mode, mark, text, op) => {
    tickerEl.style.opacity = String(op);
    tickerEl.className = `arch-ticker${mode ? ` ${mode}` : ''}`;
    if (mark !== tickerMark.textContent) tickerMark.textContent = mark;
    if (text !== lastTicker) {
      lastTicker = text;
      tickerText.textContent = text;
    }
  };
  const setGlow = (nodeEl, g) => {
    nodeEl.style.borderColor = `rgba(255, 176, 87, ${(0.11 + 0.65 * g).toFixed(3)})`;
    nodeEl.style.boxShadow = `0 0 ${Math.round(40 * g)}px rgba(255, 176, 87, ${(0.36 * g).toFixed(3)}), 0 24px 60px -32px rgba(0,0,0,.6)`;
  };
  return {
    el,
    update(t) {
      if (!centers) centers = nodeEls.map((n) => centerOf(n, diagram));
      const [L0, L1, L2, L3] = scene.lines;
      const compact = !L2;
      fadeIn(kicker, t, scene.start + 0.05, 0.45);
      fadeUp(title, t, scene.start + 0.12, 0.6, 26);
      fadeIn(sub, t, scene.start + 0.5, 0.5);
      const nodeGap = compact ? 0.26 : 0.34;
      const nodeAt = compact ? 0.85 : 1.1;
      nodeEls.forEach((n, i) => fadeUp(n, t, L0.start + nodeAt + i * nodeGap, 0.5, 22));
      linkEls.forEach((l, i) => fadeIn(l, t, L0.start + nodeAt + 0.15 + i * nodeGap, 0.4));

      const glow = nodeEls.map(() => 0);
      const place = (pktEl, p) => {
        const pos = travelAlong(centers, p);
        pktEl.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
        centers.forEach((c, i) => {
          const d = Math.hypot(pos.x - c.x, pos.y - c.y);
          glow[i] = Math.max(glow[i], clamp01(1 - d / 120));
        });
        return pos;
      };
      let reqStart;
      let reqEnd;
      let respStart;
      let respEnd;
      if (compact) {
        const d = L1.end - L1.start;
        reqStart = L1.start + 0.25;
        reqEnd = L1.start + d * 0.5;
        respStart = L1.start + d * 0.6;
        respEnd = L1.start + d * 0.94;
      } else {
        reqStart = L1.start + 0.3;
        reqEnd = L1.end + 0.18;
        respStart = L2.start + 0.85;
        respEnd = L2.end - 0.25;
      }
      if (t >= reqStart && t <= reqEnd) {
        const p = easeOut(prog(t, reqStart, reqEnd - reqStart));
        reqEl.style.opacity = String(Math.min(1, (t - reqStart) / 0.25) * Math.min(1, (reqEnd - t) / 0.2 + 0.2));
        place(reqEl, p);
      } else {
        reqEl.style.opacity = '0';
      }
      let respDone = false;
      if (t >= respStart && t <= respEnd) {
        const p = easeOut(prog(t, respStart, respEnd - respStart));
        respEl.style.opacity = String(Math.min(1, (t - respStart) / 0.25));
        place(respEl, p);
        respDone = p > 0.98;
      } else {
        respEl.style.opacity = t > respEnd ? String(Math.max(0, 1 - (t - respEnd) / 0.25)) : '0';
        respDone = t >= respEnd;
      }
      nodeEls.forEach((n, i) => setGlow(n, glow[i]));
      if (t >= respEnd) {
        setTicker(t, 'done', '✓', doneTicker, 1);
      } else if (t >= respStart - 0.1) {
        setTicker(t, 'resp', '←', respTicker, easeOut(prog(t, respStart - 0.1, 0.25)));
      } else if (t >= reqStart && t <= reqEnd + 0.3) {
        const op = Math.min(easeOut(prog(t, reqStart, 0.25)), 1 - prog(t, reqEnd + 0.05, 0.25));
        setTicker(t, 'req', '→', reqTicker, Math.max(0, op));
      } else {
        tickerEl.style.opacity = '0';
      }
      if (L3 || compact) {
        const bStart = L3 ? L3.start + 0.08 : L1.end - 0.2;
        fadeUp(batchEl, t, bStart, 0.5, 18);
        dots.forEach((d, i) => {
          const p = easeOut(prog(t, bStart + 0.17 + i * 0.06, 0.3));
          const pulse = 0.85 + 0.15 * Math.sin((t - bStart) * 5 - i * 0.6);
          d.style.opacity = String(p);
          d.style.transform = `scale(${(p * pulse).toFixed(3)})`;
        });
      } else {
        batchEl.style.opacity = '0';
      }
    },
  };
}

