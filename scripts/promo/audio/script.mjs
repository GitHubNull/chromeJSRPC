/**
 * Voiceover scripts for both promo cuts. Single source of truth for
 * TTS synthesis, subtitle cues, timeline construction and video scenes.
 *
 * Voice direction (broadcast female, steady, crisp, reliable) lives in
 * audio/tts_libtv.mjs.
 */
export const SCRIPTS = {
  landscape: {
    id: 'landscape',
    width: 1920,
    height: 1080,
    fps: 30,
    scenes: [
      {
        id: 'hook',
        vo: ['网页里的加密函数，可以直接用 Python 调吗？'],
      },
      {
        id: 'pain',
        vo: [
          '加密逻辑藏在页面里。照着抄，费时易错；站点一更新，全部返工。',
          '而 Cookie、闭包、页面状态，离开浏览器根本拿不到。',
        ],
      },
      {
        id: 'arch',
        vo: [
          'chromeJSRPC 换了一个思路：不复制算法，直接调用。',
          'Python SDK 发一条 HTTP 请求，经由 Rust 转发服务，送到 Chrome 扩展，',
          '在目标页面的原始上下文里执行函数，加密、签名、编码，原样返回。',
          '批量调用，一次往返。',
        ],
      },
      {
        id: 'demo',
        vo: [
          '看一次真实运行：在扩展控制台注册页面函数，Python 端一行调用。',
          '返回结果，与页面函数逐字节一致。',
          '批量调用，一次往返；单条失败，不影响其它项。',
        ],
      },
      {
        id: 'features',
        vo: [
          '它不止能用，还很好用。路径注册免 eval，兼容严格 CSP；表达式模式灵活组合；',
          '批量、失败隔离、超时语义完整；多标签页、严格 CSP、闭包 RSA 都能应对。',
          '附带四章十五关闯关靶场，三端代码全部开源。',
        ],
      },
      {
        id: 'outro',
        vo: ['chromeJSRPC 已在 GitHub 开源，搜索 GitHubNull。', '请仅用于已授权的测试目标与合法用途。'],
      },
    ],
  },
  portrait: {
    id: 'portrait',
    width: 1080,
    height: 1920,
    fps: 30,
    scenes: [
      {
        id: 'hook',
        vo: ['网页里的加密函数，不用抄，直接用 Python 调。'],
      },
      {
        id: 'arch',
        vo: [
          'chromeJSRPC 不复制算法，直接调用。',
          'Python 发一条 HTTP 请求，Rust 转发，Chrome 扩展在页面原始上下文里执行，结果原样返回。',
        ],
      },
      {
        id: 'demo',
        vo: [
          '注册一个函数路径，一行调用，就能拿到页面里的加密结果。',
          '批量、失败隔离、超时语义齐全；多标签页、严格 CSP、闭包 RSA 都能搞定。',
        ],
      },
      {
        id: 'outro',
        vo: ['三端开源，自带四章十五关闯关靶场。', 'GitHub 搜索 chromeJSRPC，仅限已授权测试与合法用途。'],
      },
    ],
  },
};

export function voFileName(sceneId, index) {
  return `${sceneId}_${index}`;
}
