# chromeJSRPC 宣传物料流水线（纯代码）

用代码生成 chromeJSRPC 的 B站 / 抖音宣传物料：横竖两版宣传视频、文章（Markdown + HTML）与抖音 3:4 图文卡片。全部画面来自真实运行的栈（relay + Flask 靶场 + Chrome 扩展 + Python SDK），不手绘假 UI；素材、视频、音频、文章、卡片都可以一条命令重跑。

## 产物（全部写入 `tmp/promo/`，不提交）

| 产物 | 路径 |
| --- | --- |
| B站横版视频 16:9（1920×1080） | `tmp/promo/video/chromeJSRPC-promo-16x9.mp4` |
| 抖音竖版视频 9:16（1080×1920） | `tmp/promo/video/chromeJSRPC-promo-9x16.mp4` |
| 视频封面 | `tmp/promo/video/cover-16x9.png`、`cover-9x16.png` |
| 文章（B站专栏等） | `tmp/promo/article/article.html`、`article.md`、`assets/` |
| 抖音图文卡片（3:4，1080×1440） | `tmp/promo/cards/card-01.png` … `card-07.png` |
| 抖音图文文案 | `tmp/promo/cards/caption.txt` |
| 字幕 SRT | `tmp/promo/audio/landscape.srt`、`portrait.srt` |
| 真实截图与 SDK 输出 | `tmp/promo/assets/`（`manifest.json` 记录 DOM 量取的高亮坐标） |

## 流水线结构

```
scripts/promo/
├── run_all.mjs            总编排：capture → audio → video → article → cards
├── capture/capture.mjs    起真栈（复用 scripts/e2e/lib）截图 + 跑 sdk_demo.py + 量取高亮坐标
├── audio/
│   ├── script.mjs         旁白文案与分镜脚本（横/竖两版，单一数据源）
│   ├── tts_libtv.mjs      通过 libtv CLI 批量合成旁白（Minimax-speech-2.8-hd + 新闻主播女声）
│   ├── bgm.mjs            纯代码合成 BGM（WAV，按旁白区间自动压低）
│   └── build_audio.mjs    生成时间轴 JSON / SRT / 混音 WAV+MP3
├── video/
│   ├── index.html + app.js 确定性时间轴舞台（seek(t) 逐帧可重放）
│   ├── scenes.mjs / ui.mjs 分镜构建（hook / pain / arch / demo / features / outro）
│   ├── covers.mjs + cover.css  横竖版封面
│   ├── style.css + scenes.css  视觉样式（暗色科技 + 暖金/蓝点缀）
│   └── render.mjs         Playwright 无头逐帧截图 → ffmpeg 编码 H.264/AAC MP4
├── article/
│   ├── article.md         文章正文（B站专栏可直接粘贴）
│   ├── arch.svg           架构图（暖调编辑风 SVG）
│   ├── article.css + build_article.mjs  → 自包含 HTML + 图片拷贝
│   └── publish_bili.mjs   B站专栏发布（渲染代码/表格图 + 上传配图 + 建草稿/发布）
├── cards/
│   ├── cards.html + cards.css  7 张 3:4 图文卡片
│   └── build_cards.mjs     Playwright 逐张截图 + caption.txt
└── range/
    └── banner.mjs          靶场仓库 README 暖调横幅（1920×600，输出 tmp/promo/range/range-banner.png）
```

## 运行

前置：
- 已构建 `src/relay/target/release/jsrpc-relay`（`cargo build --release`）与 `src/extension/dist`（`pnpm build`）
- 已初始化靶场依赖：`uv sync --project test`
- 依赖安装：`cd scripts/promo && pnpm install`
- 旁白合成需要 `libtv` CLI 已登录（`libtv account list` 正常），且 `tmp/promo/tts` 已绑定画布：
  ```bash
  mkdir -p tmp/promo/tts && cd tmp/promo/tts
  libtv project create "chromeJSRPC 宣传片旁白"   # 取返回的 uuid
  libtv project use <uuid>
  ```

全流程：

```bash
cd scripts/promo
node run_all.mjs --with-tts          # 含 libtv TTS 合成（首次约 5–10 分钟；已有缓存会跳过）
node run_all.mjs --skip-capture      # 复用已有截图与旁白，只重做音频/视频/文章/卡片
```

分步执行：

| 步骤 | 命令 |
| --- | --- |
| 采集真实素材 | `node capture/capture.mjs` |
| 合成旁白（libtv） | `node audio/tts_libtv.mjs`（`--force` 强制重生成） |
| 时间轴 + 混音 | `node audio/build_audio.mjs`（加 `--estimate` 可无旁白估算时长） |
| 预览帧 | `node video/render.mjs --step preview --layout landscape --times 3.5,25,44` |
| 封面 | `node video/render.mjs --step cover` |
| 正片 | `node video/render.mjs --step full`（可加 `--layout landscape` 单渲染） |
| 文章 | `node article/build_article.mjs` |
| 卡片 | `node cards/build_cards.mjs` |

## 关键实现说明

- **确定性分镜**：`video/app.js` 暴露 `window.__promo.seek(t)`，场景动画全部是时间的纯函数（无 CSS transition/动画），
  `render.mjs` 按 `fps` 逐帧调用 `seek(i/fps)` 截图再交给 ffmpeg，任意时刻可单独导出预览帧。
- **旁白驱动时序**：`audio/build_audio.mjs` 用 ffprobe 量取每条旁白时长，写入
  `timeline-<layout>.json`（场景起止、字幕 cue、逐行旁白时间）；视频分镜按 `scene.lines[i]` 的时间点对齐动画，
  改文案后重跑 TTS + 音视频即可自动重排，无需改动画代码。
- **旁白音色**：`audio/tts_libtv.mjs` 固定 `Minimax-speech-2.8-hd` + `Chinese (Mandarin)_News_Anchor`
  （新闻主播音色：沉稳、干练的播报腔；用户试听后确认沿用），带 sha1 缓存，文案不变不会重复生成。
- **BGM**：`audio/bgm.mjs` 纯 JS 合成（pad / sub pulse / pluck / air noise），按旁白区间自动 ducking，
  无版权风险；`build_audio.mjs` 用 ffmpeg 混音并做响度归一（-15 LUFS）。
- **真实素材与高亮**：`capture.mjs` 在真实页面上用 `getBoundingClientRect()` 量取高亮目标坐标写入
  `assets/manifest.json`，视频/封面/卡片据此定位高亮框，避免手写百分比漂移。
- **事实校验**：文案与分镜已按项目真实能力校对（iframe 子页不直接支持、expression 依赖 `unsafe-eval`、
  仅主 frame 注入等，见文章「边界与已知限制」）。
- **编码规范**：单文件 ≤ 500 行；代码标识符英文、注释仅写「为什么」；产物与运行日志全部落 `tmp/promo/`（已 gitignore）。

## B站 发布（bili CLI）

`bili` CLI 已登录时可直接发布：

```bash
# 视频（16:9 横版 + 封面/简介/标签，默认勾选「含AI生成内容」声明）
bili upload video tmp/promo/video/chromeJSRPC-promo-16x9.mp4 \
  --title "…" --desc-file tmp/promo/bili/video-desc.txt --cover tmp/promo/video/cover-16x9.png \
  --zone 1012 --tag 网络安全 --tag Python --dynamic "…"

# 专栏：生成 B站 允许标签的 HTML + 代码/表格/架构图 PNG，上传配图并建草稿→发布
node article/publish_bili.mjs --prepare
node article/publish_bili.mjs --publish
```

`publish_bili.mjs` 会把 `article.md` 的代码块、表格、SVG 架构图渲染成 PNG（B站专栏编辑器不支持 `<pre>/<code>/<table>/<hr>`），图片上传后自动回填 `<figure>`，并保存上传结果到 `tmp/promo/bili/article/publish-result.json`（可断点续跑）。

## 抖音 发布（浏览器创作者中心）

抖音开放平台 CLI 仅提供查询能力，发布走创作者中心（creator.douyin.com，需扫码 + 短信身份验证）：

1. 「发布视频」上传 `tmp/promo/video/chromeJSRPC-promo-9x16.mp4`；标题 ≤20/30 字限制按页面提示填，
   作品简介用 `cards/caption.txt` 合并为单段（编辑器对换行/清空不友好，建议一次性插入）；
   竖封面 3:4 上传 `cards/card-01.png`（自动生成横封面），自主声明选「内容由AI生成」。
2. 「发布图文」上传 `cards/card-01…07.png`（默认首图即封面），标题 ≤20 字，简介同上。
3. 注意：`creator.douyin.com` 的 ace 编辑器忽略 Playwright 键盘事件，写描述用
   `el.focus() + document.execCommand('insertText', false, text)` 一次性写入，操作前先在全新上传页确认干净状态。

## README 横幅

- 主仓：`doc/assets/readme-banner.png`（复用 16:9 宣传封面 `tmp/promo/video/cover-16x9.png`）
- 靶场（`test/` 子模块）：`test/assets/readme-banner.png`，由 `node range/banner.mjs` 渲染到
  `tmp/promo/range/range-banner.png` 后拷贝入靶场仓库

## README 界面预览截图

- 主仓：`doc/assets/screenshots/console-{settings,registrations,registration-dialog,invoke-logs}.png`
  （2880×1800 真机界面，复用 `capture/capture.mjs` 采集的 `tmp/promo/assets/ext-{settings,registrations,dialog,logs}.png`）
