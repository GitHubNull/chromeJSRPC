import { ICONS, browserMock, esc } from './ui.mjs';

export function buildCover(stage, layout, sdk, manifest) {
  const result = esc(sdk.single);
  const spotRect = manifest?.spots?.login?.encryptCard;
  const spotStyle = spotRect
    ? `left:${spotRect.left}%;top:${spotRect.top}%;width:${spotRect.width}%;height:${spotRect.height}%`
    : '';
  const labelStyle = spotRect
    ? `left:${spotRect.left + 0.4}%;top:${spotRect.top + 0.5}%`
    : '';
  const cover = document.createElement('div');
  cover.className = `cover cover-${layout}`;
  cover.innerHTML = `
    <div class="cover-head">
      <div class="kicker">开源 · MIT · 三端代码 + 15 关闯关靶场</div>
      <h1 class="cover-title">把网页里的<span class="amber">加密函数</span><br>变成 <span class="blue">HTTP API</span></h1>
      <p class="cover-sub">chromeJSRPC —— 远程调用网页里已有的 JS 函数<br>批量一次往返 · 失败隔离 · 超时语义完整</p>
      <div class="cover-flow">
        <span class="pill pill-amber">Python SDK</span>
        <span class="cover-arrow">→</span>
        <span class="pill pill-blue">Rust Relay</span>
        <span class="cover-arrow">→</span>
        <span class="pill pill-green">Chrome 扩展</span>
        <span class="cover-arrow">→</span>
        <span class="pill">目标页面</span>
      </div>
    </div>
    <div class="cover-visual">
      <div class="cover-browser">
        ${browserMock({
          url: 'http://127.0.0.1:8787/login',
          img: '/assets/range-login.png',
          bodyHtml:
            `<div class="spot cover-spot" style="${spotStyle}"></div><div class="spot-label cover-spot-label" style="${labelStyle}">AppCrypto.encrypt · 页面里的加密函数</div>`,
        })}
      </div>
      <div class="term cover-term">
        <div class="term-bar"><span class="browser-dots"><i></i><i></i><i></i></span><span class="term-title">python · chrome_jsrpc SDK</span></div>
        <div class="term-body">
          <div class="tline"><span class="t-prompt">&gt;&gt;&gt; </span><span class="t-cmd">client.call("rangeEncrypt", "hello", "k1")</span></div>
          <div class="tline t-out">'${result}'</div>
        </div>
      </div>
    </div>
    <div class="cover-foot">
      <div class="card cover-github">
        ${ICONS.github}
        <div class="cover-repo">
          <b>GitHubNull / chromeJSRPC</b>
          <span>github.com/GitHubNull/chromeJSRPC</span>
        </div>
      </div>
      <div class="cover-note">仅限已授权的测试目标与合法用途</div>
    </div>`;
  stage.appendChild(cover);
}
