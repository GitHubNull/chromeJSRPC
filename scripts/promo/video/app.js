import { buildArch, buildHook, buildPain } from './scenes.mjs';
import { buildDemo, buildFeatures, buildOutro } from './scenes-more.mjs';
import { ICONS, easeOut, prog } from './ui.mjs';
import { buildCover } from './covers.mjs';

const BUILDERS = {
  hook: buildHook,
  pain: buildPain,
  arch: buildArch,
  demo: buildDemo,
  features: buildFeatures,
  outro: buildOutro,
};

const params = new URLSearchParams(location.search);
const layout = params.get('layout') === 'portrait' ? 'portrait' : 'landscape';
const mode = params.get('mode') || 'video';
const stage = document.getElementById('stage');
stage.dataset.layout = layout;
const dims = layout === 'portrait' ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 };
stage.style.width = `${dims.w}px`;
stage.style.height = `${dims.h}px`;
document.body.style.width = `${dims.w}px`;
document.body.style.height = `${dims.h}px`;

function buildChrome() {
  stage.innerHTML = `
    <div id="bg"></div>
    <div id="grain"></div>
    <div class="topbar">
      <div class="brand">
        <div class="brand-mark">${ICONS.code}</div>
        <span class="brand-name">chromeJSRPC</span>
        <span class="brand-sub">远程调用目标网页 JS 函数</span>
      </div>
      <div class="topbar-right">OPEN SOURCE · MIT</div>
    </div>
    <div id="scenes"></div>
    <div id="subtitle"></div>
    <div id="progress"><i></i></div>`;
}

async function bootCover() {
  const [sdk, manifest] = await Promise.all([
    fetch('/assets/sdk_demo.json').then((r) => r.json()),
    fetch('/assets/manifest.json').then((r) => r.json()),
  ]);
  buildChrome();
  buildCover(stage, layout, sdk, manifest);
  window.__promo = { layout, duration: 0, fps: 30, width: dims.w, height: dims.h, seek() {} };
  window.__promoReady = true;
}

async function bootVideo() {
  const [timeline, sdk, manifest] = await Promise.all([
    fetch(`/data/timeline-${layout}.json`).then((r) => r.json()),
    fetch('/assets/sdk_demo.json').then((r) => r.json()),
    fetch('/assets/manifest.json').then((r) => r.json()),
  ]);
  buildChrome();
  const scenesRoot = document.getElementById('scenes');
  const ctx = { layout, sdk, manifest, timeline };
  const built = timeline.scenes.map((scene) => {
    const builder = BUILDERS[scene.id];
    const b = builder ? builder(ctx, scene) : { el: document.createElement('div'), update() {} };
    b.el.dataset.scene = scene.id;
    scenesRoot.appendChild(b.el);
    return { scene, el: b.el, update: b.update };
  });
  const subEl = document.getElementById('subtitle');
  const barEl = document.querySelector('#progress > i');
  let lastCue = '';

  function seek(t) {
    const time = Math.max(0, Math.min(timeline.duration, t));
    built.forEach((b, idx) => {
      const { scene } = b;
      const isLast = idx === built.length - 1;
      const visible = time >= scene.start - 0.2 && (isLast || time <= scene.end + 0.25);
      if (!visible) {
        b.el.style.display = 'none';
        b.el.style.opacity = '0';
        return;
      }
      b.el.style.display = 'block';
      const fadeInP = easeOut(prog(time, scene.start - 0.2, 0.4));
      const fadeOutP = isLast ? 1 : 1 - prog(time, scene.end + 0.02, 0.24);
      b.el.style.opacity = String(Math.max(0, Math.min(fadeInP, fadeOutP)));
      b.update(time, scene);
    });

    const cue = timeline.cues.find((c) => time >= c.start - 0.12 && time <= c.end + 0.15);
    if (cue) {
      const op = Math.min(easeOut(prog(time, cue.start - 0.12, 0.22)), 1 - prog(time, cue.end, 0.18));
      if (lastCue !== cue.text) {
        subEl.textContent = cue.text;
        lastCue = cue.text;
      }
      subEl.style.opacity = String(Math.max(0, op));
    } else {
      subEl.style.opacity = '0';
    }
    barEl.style.width = `${Math.min(100, (time / timeline.duration) * 100)}%`;
  }

  window.__promo = {
    layout,
    duration: timeline.duration,
    fps: timeline.fps,
    width: timeline.width,
    height: timeline.height,
    seek,
  };
  seek(0);
  window.__promoReady = true;
}

(mode === 'cover' ? bootCover() : bootVideo()).catch((err) => {
  window.__promoError = String(err && err.stack ? err.stack : err);
  console.error(err);
});
