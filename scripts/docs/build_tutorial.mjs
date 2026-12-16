import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');

const CHAPTERS = [
  { id: 'c1', file: 'doc/usage/quickstart.md', kicker: '第一部分', short: '快速开始' },
  { id: 'c2', file: 'doc/usage/extension.md', kicker: '第二部分', short: '扩展使用说明' },
  { id: 'c3', file: 'doc/usage/relay.md', kicker: '第三部分', short: 'Relay 使用说明' },
  { id: 'c4', file: 'doc/usage/sdk.md', kicker: '第四部分', short: 'SDK 使用说明' },
  { id: 'c5', file: 'doc/legal/disclaimer.md', kicker: '附录', short: '法律免责声明' },
];

const DOC_TARGETS = new Map([
  ['quickstart.md', 'c1'],
  ['extension.md', 'c2'],
  ['relay.md', 'c3'],
  ['sdk.md', 'c4'],
  ['disclaimer.md', 'c5'],
]);

function parseArgs(argv) {
  const opts = { version: '', out: path.join(repoRoot, 'tmp', 'tutorial') };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version') opts.version = argv[++i] ?? '';
    else if (arg === '--out') opts.out = argv[++i] ?? '';
    else throw new Error(`未知参数: ${arg}`);
  }
  if (!opts.version) {
    const cargo = fs.readFileSync(path.join(repoRoot, 'src/relay/Cargo.toml'), 'utf8');
    opts.version = cargo.match(/^version\s*=\s*"([^"]+)"/m)?.[1] ?? '';
  }
  if (!opts.version) throw new Error('未能确定教程版本号');
  return opts;
}

function githubSlug(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

function rewriteLinks(markdown) {
  return markdown.replace(/\[([^\]]+)\]\(([^)\s]+)([^)]*)\)/g, (full, text, target, suffix) => {
    const [file, anchor] = target.split('#');
    const chapterId = DOC_TARGETS.get(file);
    if (!chapterId) return full;
    const slug = anchor ? `${chapterId}-${anchor.toLowerCase()}` : chapterId;
    const label = text === file ? CHAPTERS.find((c) => c.id === chapterId).short : text;
    return `[${label}](#${slug}${suffix})`;
  });
}

function scanHeadings(markdown, chapterId) {
  const headings = [];
  const used = new Map();
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!m) continue;
    const depth = m[1].length;
    const base = depth === 1 ? chapterId : `${chapterId}-${githubSlug(m[2])}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count}`;
    headings.push({ depth, text: m[2], id });
  }
  return headings;
}

function renderChapter(chapter, markdown) {
  const headings = scanHeadings(markdown, chapter.id);
  let cursor = 0;
  const md = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const inline = this.parser.parseInline(tokens);
        const heading = headings[cursor++];
        if (!heading) throw new Error(`标题计数不一致: ${chapter.file}`);
        return `<h${depth} id="${heading.id}">${inline}</h${depth}>\n`;
      },
    },
  });
  const body = md
    .parse(markdown)
    .replace(/<table>([\s\S]*?)<\/table>/g, '<div class="table-wrap"><table>$1</table></div>');
  if (cursor !== headings.length) throw new Error(`标题渲染数不一致: ${chapter.file}`);
  return { headings, body };
}

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function main() {
  const opts = parseArgs(process.argv);
  const css = fs.readFileSync(path.join(scriptDir, 'tutorial.css'), 'utf8');
  const date = new Date().toISOString().slice(0, 10);

  const chapters = CHAPTERS.map((chapter) => {
    const raw = fs.readFileSync(path.join(repoRoot, chapter.file), 'utf8');
    const linked = rewriteLinks(raw);
    const { headings, body } = renderChapter(chapter, linked);
    const title = headings.find((h) => h.depth === 1);
    if (!title) throw new Error(`${chapter.file} 缺少一级标题`);
    return { chapter, linked: linked.trim(), headings, body, title };
  });

  const mdToc = chapters
    .map(({ chapter, title, headings }) => {
      const subs = headings
        .filter((h) => h.depth === 2)
        .map((h) => `  - [${h.text}](#${h.id})`);
      return [`- [${title.text}](#${chapter.id})`, ...subs].join('\n');
    })
    .join('\n');

  const combinedMarkdown = [
    `# chromeJSRPC 使用教程（v${opts.version}）`,
    '',
    `> 生成日期：${date} · 涵盖 Chrome 扩展、Rust relay、Python SDK 与测试靶场联调。`,
    '> 仅限已授权的测试目标与合法用途。',
    '',
    '## 目录',
    '',
    mdToc,
    ...chapters.map(({ chapter, linked }) => [
      '',
      '---',
      '',
      `<!-- ${chapter.kicker} · ${chapter.file} -->`,
      '',
      linked.replace(/^#\s+(.+)$/m, `<a id="${chapter.id}"></a>\n\n# $1`),
    ].join('\n')),
    '',
  ].join('\n').replace(/\n{3,}/g, '\n\n');

  const mdName = `chrome-jsrpc-tutorial-${opts.version}.md`;
  const htmlName = `chrome-jsrpc-tutorial-${opts.version}.html`;
  const pdfName = `chrome-jsrpc-tutorial-${opts.version}.pdf`;

  const chaptersHtml = chapters
    .map(({ chapter, body }) => `
<section class="chapter">
  <div class="chapter-kicker">${escapeHtml(chapter.kicker)}</div>
  ${body}
</section>`)
    .join('\n');

  const tocHtml = chapters
    .map(({ chapter, title, headings }) => {
      const subs = headings
        .filter((h) => h.depth === 2)
        .map((h) => `<li class="toc-h2"><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`)
        .join('');
      return `<li><a href="#${chapter.id}">${escapeHtml(title.text)}</a><ul>${subs}</ul></li>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>chromeJSRPC 使用教程（v${escapeHtml(opts.version)}）</title>
  <style>
${css}
  </style>
</head>
<body>
  <header class="cover">
    <span class="badge">chromeJSRPC · 使用教程</span>
    <h1>chromeJSRPC 使用教程</h1>
    <p class="subtitle">远程调用目标浏览器网页 JS 函数的工具套件：Chrome MV3 扩展 · Rust relay · Python SDK · 分级测试靶场</p>
    <div class="meta">
      版本：<strong>v${escapeHtml(opts.version)}</strong><br>
      生成日期：${date}<br>
      内容来源：<code>doc/usage/</code> 与 <code>doc/legal/</code>
    </div>
    <p class="notice"><strong>合规提示：</strong>本工具仅限用于你拥有所有权或已获得明确授权的测试目标与合法用途。下载、构建或使用本项目即表示同意附录《法律免责声明》。</p>
  </header>

  <nav class="toc">
    <p class="toc-title">目录</p>
    <ul>
      ${tocHtml}
    </ul>
  </nav>

  <main>
    ${chaptersHtml}
  </main>
</body>
</html>
`;

  fs.mkdirSync(opts.out, { recursive: true });
  fs.writeFileSync(path.join(opts.out, mdName), combinedMarkdown);
  fs.writeFileSync(path.join(opts.out, htmlName), html);
  fs.writeFileSync(
    path.join(opts.out, 'manifest.json'),
    `${JSON.stringify({ version: opts.version, date, md: mdName, html: htmlName, pdf: pdfName }, null, 2)}\n`,
  );
  console.log(`教程已生成: ${mdName}, ${htmlName} → ${opts.out}`);
}

main();
