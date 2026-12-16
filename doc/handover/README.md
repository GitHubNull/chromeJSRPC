# 任务交接文档（handover）

> 更新时间：2026-12-17（新增 `scripts/promo/` 宣传物料纯代码流水线，并已发布到 B站 视频/专栏与抖音视频/图文；主仓与靶场 README 顶部新增宣传横幅，主仓 README 新增扩展控制台界面预览截图；**v0.2.0 已发版**）。本文件记录当前完成度、已验证清单、重验步骤、已知限制与后续建议。

## 1. 当前现状

chromeJSRPC 已按需求与批准的实施计划**完整实现**，三端（Chrome MV3 扩展 / Rust relay / Python SDK）、全链路 E2E、测试靶场与全部文档均已完成，全部门禁通过。

- GitHub 发布流水线：`.github/workflows/release.yml` 支持推 `v*` SemVer 标签自动构建并创建 GitHub Release，以及 `workflow_dispatch` 手动构建（仅存 Action artifacts）。产物含测试靶场 zip、扩展 zip、relay 四平台二进制（Linux x86_64 / Windows x86_64 / macOS arm64 / macOS x86_64）、Python SDK wheel+sdist、使用教程（md / 自包含 html / pdf）与 `SHA256SUMS.txt`。
- 使用教程导出：`scripts/docs/build_tutorial.mjs` 以 `doc/usage/{quickstart,extension,relay,sdk}.md` + `doc/legal/disclaimer.md` 为单一来源，合成带封面/目录/章节锚点的 Markdown 与自包含 HTML；CI 安装 `fonts-noto-cjk` 后用预装 Chrome 无头打印 A4 PDF。
- 宣传物料（B站 / 抖音，纯代码流水线 `scripts/promo/`）：真栈截图采集（复用 `scripts/e2e/lib`，并量取高亮坐标写入 `manifest.json`）→ libtv CLI TTS 旁白（`Minimax-speech-2.8-hd` + `Chinese (Mandarin)_News_Anchor` 新闻主播音色，sha1 缓存）与纯代码合成 BGM → 确定性时间轴逐帧渲染 16:9（1920×1080）与 9:16（1080×1920）H.264/AAC 视频 + 封面 → 暖调编辑风文章（Markdown + 自包含 HTML + 架构 SVG）→ 抖音 7 张 3:4 图文卡片 + 文案。产物全部写 `tmp/promo/`（gitignore），`run_all.mjs` 一键编排，详见 `scripts/promo/README.md`。2026-12-17 已发布：**B站视频** `BV1QjmSzhECw`（开放浏览，https://www.bilibili.com/video/BV1QjmSzhECw ）、**B站专栏** `cv54416933`（已发布，https://www.bilibili.com/read/cv54416933 ）、**抖音视频**（9:16，封面 `card-01.png`、自主声明“内容由AI生成”，00:38 发布成功）与**抖音图文**（7 张 3:4 卡片，发布成功）。
- 开源与发版：主仓与靶场均已转为公开仓库（历史提交邮箱已统一重写为 GitHub noreply），工作流不再强制要求 `SUBMODULE_TOKEN`；远端 `workflow_dispatch` 全矩阵验证（Run `49829176944`）与首个 `v0.1.0` 正式发版（Run `49830377983`，10/10 job 全绿，12 份资产）均已通过，Release 地址：https://github.com/GitHubNull/chromeJSRPC/releases/tag/v0.1.0 。**v0.2.0** 已于 2026-12-17 发布（Run `49851193539`，10/10 job 全绿，12 份资产）：新增 `scripts/promo/` 宣传物料纯代码流水线（视频/文章/图文卡片/README 横幅）并完成 B站 与抖音发布、主仓与靶场 README 顶部宣传横幅及主仓 README 扩展控制台界面预览截图，四处版本号与锁文件同步升至 0.2.0；Release 地址：https://github.com/GitHubNull/chromeJSRPC/releases/tag/v0.2.0 。

- 调用链路：`Python SDK → HTTP(Bearer) → Rust relay → WebSocket → Chrome MV3 扩展 SW → chrome.scripting.executeScript(world=MAIN) → 页面函数`，结果原路返回。
- 测试靶场：独立公开仓库 `GitHubNull/chromeJSRPC-range`（`main`），以 git 子模块挂在主仓库 `test/`（同一提交）；Flask 后端提供多页靶场与 JSON API（`/api/health`、`/api/login`、`/api/vault/login`、`/api/me`、`/api/orders`、`/api/records` 等），页面函数通过 `fetch` 与后端交互（加密登录、会话 Cookie、签名下单、闭包内 2048 位 RSA 加密登录）；`/vault` 进阶场景提供不挂 `window` 的闭包 RSA 函数，需断点挂载或 DOM 调试句柄接入。
- 分级闯关：首页 `/` 是「关卡地图」（4 章 15 关、暖调高级编辑风视觉、本地通关进度与重置），每关 `/lab/01`…`/lab/15` 含任务简报、知识点、步骤、验收标准、折叠提示/参考解法与通关标记；原有场景页保留为「自由沙盒」。
- 功能：
  - 函数注册（`path` 全局函数路径，无需 eval / `expression` 任意 JS 函数表达式，两模式并存）；
  - relay：多 Agent 连接、按 `agent`（名称或 ID）/函数声明路由、单条与批量（`args` / `items` 互斥）、`tab_id` 与 `timeout_ms` 覆盖、超时/断连/迟到结果处理、统一 JSON 错误信封；
  - 扩展控制台（`app.html`）：函数注册（搜索/增删改/试跑）、调用记录（搜索/分页/清空）、连接设置（地址归一化/Token/Agent 名称/Agent ID 复制/保存并重连）、顶栏实时连接状态；
  - SDK：同步 `JsrpcClient` + 异步 `AsyncJsrpcClient`，`call` / `batch`（`raise_on_error` 两模式、`BatchOutcome`）/ `agents` / `health`，异常体系 `JsrpcError > TransportError | AuthenticationError | RemoteError | BatchError`；
  - E2E：真实 relay + 真实 Chrome for Testing + 真实未打包扩展 + `test/` 靶场 Flask 服务（17 条注册、后端交互、闭包 RSA、严格 CSP、iframe 限制、超时、序列化边界、多标签页、异步客户端、分级关卡与进度校验）+ 后端记录核对 + 截图留档。
  - 使用文档新增真实页面案例：DevTools 断点定位与闭包组件方法挂载（`window.__jsrpcTarget = this`）、URL 匹配模式匹配当前标签页 URL（非接口域名）、SDK 单条/批量/多行文本文件分批调用示例。

## 2. 交付物清单

| 位置 | 内容 |
| --- | --- |
| `src/extension/` | MV3 扩展源码、单测（4 文件 41 例）、`dist/` 构建产物 |
| `src/relay/` | Rust 服务源码、集成测试（15 例）、`target/release/jsrpc-relay` |
| `src/sdk/` | Python SDK 源码、单测（25 例）、`uv.lock`、`.venv/`（本地产物） |
| `test/` | git 子模块 `GitHubNull/chromeJSRPC-range`：Flask 靶场（`server.py`、`levels*.py` 15 关内容、`templates/`、`static/`、`assets/readme-banner.png`、`pyproject.toml`、`uv.lock`、`README.md`）、本地 `.venv/`（未入库） |
| `scripts/e2e/` | `run_e2e.mjs`、`sdk_check.py`、`range_expect.py`、`lib/{harness,browser,scenario,tabs}.mjs`、`package.json`（`playwright-core`） |
| `scripts/icons/generate_icons.py` | 扩展 16/48/128 图标生成脚本（纯标准库） |
| `scripts/docs/` | 使用教程导出：`build_tutorial.mjs`、`tutorial.css`、`package.json`（`marked`） |
| `scripts/promo/` | 宣传物料纯代码流水线：`run_all.mjs`、`capture/`、`audio/`（`script.mjs` 旁白单一来源、`tts_libtv.mjs`、`bgm.mjs`、`build_audio.mjs`）、`video/`（确定性时间轴舞台 + 分镜 + `render.mjs`）、`article/`（`article.md`、`arch.svg`、`build_article.mjs`、`publish_bili.mjs` B站专栏发布）、`cards/`（7 张 3:4 图文卡片 + `build_cards.mjs`）、`range/banner.mjs`（靶场 README 横幅）、`lib/`（静态服务器与路径）、`README.md` |
| `tmp/promo/` | 宣传物料产物（已 gitignore）：`video/chromeJSRPC-promo-16x9.mp4`、`chromeJSRPC-promo-9x16.mp4`、`cover-16x9.png`、`cover-9x16.png`、`article/article.html|md|assets/`、`cards/card-01…07.png` + `caption.txt`、`audio/`（时间轴、SRT、混音、旁白缓存）、`assets/`（真实截图与 SDK 输出）、`tts/`（libtv 画布绑定）、`logs/` |
| `.github/workflows/release.yml` | GitHub Actions 发布流水线：validate → relay 四平台 / 扩展 / SDK / 靶场 / 教程并行构建 → Release 汇总 |
| 根目录 | `README.md`、`AGENTS.md`、`LICENSE`（MIT）、`.gitignore`、`.gitmodules` |
| `doc/usage/` | `quickstart.md`、`extension.md`、`relay.md`、`sdk.md`、`release.md` |
| `doc/ai-guide/` | `README.md`（规范/门禁/坑/修改指引）、`architecture.md`（协议与内部设计事实来源） |
| `doc/legal/` | `disclaimer.md`（法律免责声明） |
| `doc/handover/` | 本文件 |
| `doc/assets/` | `readme-banner.png`（主仓 README 顶部宣传横幅，复用 16:9 封面）、`screenshots/console-*.png`（扩展控制台 4 张真实界面截图：连接设置 / 函数注册 / 新增注册弹窗 / 调用记录，2880×1800） |
| `tmp/e2e/` | E2E 产物：`e2e-report.json`、`e2e.log`、`relay.log`、`range.log`、`ui-registrations.png`、`ui-logs.png`、`chrome-profile/`（已 gitignore） |

## 3. 已验证清单（本轮实测结果）

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| relay 测试 | `cd src/relay && cargo test` | 15 passed, 0 failed |
| relay 构建 | `cd src/relay && cargo build --release` | 成功生成 `src/relay/target/release/jsrpc-relay` |
| 扩展类型检查 | `cd src/extension && pnpm typecheck` | vue-tsc 无错误 |
| 扩展单测 | `cd src/extension && pnpm test` | 4 文件 41 passed（url-match 10 / validation 9 / relay-url 9 / page-runner 13） |
| 扩展构建 | `cd src/extension && pnpm build` | `dist/` 含 `manifest.json`、`app.html`、`background.js`（10.78 kB + assets 共享 chunk）、`icons/`、`assets/`（含 CSS 与字体）；仅有 app 主 chunk >500 kB 的提示性警告，不影响运行 |
| SDK 测试 | `cd src/sdk && uv sync && uv run pytest` | 25 passed（同步 16 + 异步 9），无警告 |
| 靶场依赖/冒烟 | `uv sync --project test`；启动 `uv run --project test python test/server.py` | Flask 3.1.3 装入 `test/.venv`；`/api/health`、各页面 200、`/strict` 带 CSP 响应头、登录/会话/订单/记录与 `/api/vault/login` RSA 解密（对 512 位密文 Flask test_client 校验成功/错误密文 401）冒烟通过 |
| 全链路 E2E | 仓库根 `node scripts/e2e/run_e2e.mjs` | 输出 `E2E_OK`，`tmp/e2e/e2e-report.json` 中 `ok: true` |
| 发布工作流静态检查 | `actionlint .github/workflows/release.yml`（v1.7.12）+ PyYAML 提取 20 个 bash `run:` 块 `bash -n` + 模拟 push/dispatch 实跑 `validate` | 全部通过：合法 tag / `+build` 通过，版本不一致与 `v01.0.0` 前导零正确拒绝 |
| 打包脚本本地实跑 | 扩展 zip（469K，`manifest.json` 在根）、SDK `uv build`（whl 6.2K + sdist 19K）、靶场 zip（78K）解包到 `tmp/` 后 `uv sync` 启动 | `/api/health` 返回 `{"service":"chromeJSRPC-range","status":"ok"}` |
| 使用教程导出与排版 | `node scripts/docs/build_tutorial.mjs --out tmp/tutorial` + 本机 Chrome for Testing 156 无头打印 PDF | 生成 md（53K）/ 自包含 html（77K）/ A4 PDF（28 页，2.2M）；HTML 51 个链接、67 个唯一 id 与 MD 46 个唯一链接锚点全部命中；目视抽查封面、单页目录、表格/代码页与免责声明分页正常 |
| 远端 Actions 运行 | `workflow_dispatch`（Run `49829176944`）与 `v0.1.0` 标签发版（Run `49830377983`） | 全部通过：validate + 四平台 relay + 扩展 + SDK + 靶场 + 教程共 9 个构建 job 全绿；`workflow_dispatch` 正确跳过 Release；`v0.1.0` 自动创建正式 Release 并上传 12 份资产（含 `SHA256SUMS.txt`）。修复记录：`setup-uv` 无 `v10` 浮动标签改为 `@v10.4.2`；`gh release create` 改在仓库根目录执行以支持 `--verify-tag` |
| `v0.2.0` 标签发版 | 四处版本号 + 扩展 `manifest.json` + SDK `__version__` + 三个锁文件升至 `0.2.0`（`test/` 子模块单独提交推送 `e134ddd`），主仓 `b94db5e` 打 `v0.2.0` 标签推送（Run `49851193539`） | 本地门禁全绿：relay 15 / SDK 25（`uv sync --locked`）/ 扩展 41 + dist `manifest.json` 0.2.0 / E2E `E2E_OK`（health version `0.2.0`）；远端 10/10 job 全绿（validate + 四平台 relay + 扩展 + SDK + 靶场 + 教程 + Release 汇总），Release 已发布 12 份资产（全部 `0.2.0` 命名 + `SHA256SUMS.txt`）：https://github.com/GitHubNull/chromeJSRPC/releases/tag/v0.2.0 |
| 已发布资产本机裸跑验收 | `gh release download v0.1.0` 至 `tmp/release-verify/` 后 `sha256sum -c` + 解包启动 | 11/11 校验和一致；Linux relay `--help` 与启动鉴权（无 token 401、带 token `/api/v1/agents` 200）通过；靶场 zip 解包 `uv sync --locked` 启动后 `/api/health` 返回 ok；扩展 zip 根目录含 `manifest.json`/`app.html`/`background.js`/`icons/`；SDK wheel 在全新 venv 安装并导入成功 |
| 宣传物料·真栈素材采集 | `cd scripts/promo && node capture/capture.mjs` | `CAPTURE_OK`：真实栈（relay+靶场+扩展）产出 10 张 2880×1800 截图（range-home/login/vault/strict、lab-01、ext-dialog/registrations/logs/settings）、`sdk_demo.json`（单条 `enc:Mj82NjUmMWs=`、批量 3 条、隔离 `[true,false,true]`、async）、`manifest.json` 高亮坐标（DOM 实测） |
| 宣传物料·旁白与混音 | `node audio/tts_libtv.mjs` → `node audio/build_audio.mjs` | libtv 画布 `chromeJSRPC 宣传片旁白` 合成 22 条旁白（横 15 + 竖 7，`Minimax-speech-2.8-hd` + `Chinese (Mandarin)_News_Anchor`，sha1 缓存）；时间轴 104.552s / 53.532s、SRT 15 / 7 条 cue；纯 JS BGM + ffmpeg 混音时长与时间轴逐毫秒一致，响度 -15.1 / -15.0 LUFS、TP -1.49 / -1.50（修复过中间 loudnorm 导致 amix 截断 3s 的问题） |
| 宣传物料·视频与封面 | `node video/render.mjs --step cover` + `--step full` | 横版 `chromeJSRPC-promo-16x9.mp4`（1920×1080，30fps，H.264 607k + AAC 44.1k 立体声 195k，104.55s，10.6MB）、竖版 `chromeJSRPC-promo-9x16.mp4`（1080×1920，53.53s，5.8MB）；确定性逐帧 seek 渲染（3137 + 1606 帧，渲染后自动清理帧目录）；成片响度 -15.1 / -15.1 LUFS；抽帧目视检查（hook/arch 请求与回包/终端真实输出/demo 高亮/outro）与封面 16:9、9:16 均已核对 |
| 宣传物料·文章与抖图卡片 | `node article/build_article.mjs`；`node cards/build_cards.mjs` | 文章 `article.html`（自包含 CSS + 真实截图 + `arch.svg` 架构图）与 `article.md` 已目视检查；抖音 3:4 卡片 7 张（1080×1440，含真实截图高亮与真实调用输出）+ `caption.txt` 已逐张核对 |
| 宣传物料·发布（B站） | `bili upload video`（16:9 成片 + cover-16x9 + desc/标签/科技数码 1012，AI 声明默认开）；`node article/publish_bili.mjs --prepare/--publish` | 视频 `BV1QjmSzhECw` 已通过审核「开放浏览」（2026-12-17 00:22:42，含AI生成内容声明）；专栏 `cv54416933` 已发布（00:26:44，分类 科技→学习 34，配图 11 张为代码/表格/架构图 PNG + 真实截图，`article image` 限流自动等待并断点续跑） |
| 宣传物料·发布（抖音） | 无头 Chromium + CDP 操作创作者中心（扫码 + 短信身份验证登录，全新隔离 profile，未触碰用户浏览器数据） | 竖版视频（9:16，作品描述 432/1000，竖封面=card-01.png + 自动生成横封面，自主声明「内容由AI生成」，00:38 发布成功）与图文（7 张 3:4 卡片，标题 18/20，描述 432/1000，AI 声明，发布成功）均出现在作品管理；发布后已关闭浏览器并清理登录 profile |

E2E 最近一次通过时的 report 摘要：Service Worker `chrome-extension://<id>/background.js`；页面前置 `StrictCrypto.evalBlocked === true`、iframe 子 frame 独有 `childOnly`、4 个 tabs 页识别正确、`/vault` 无全局入口后经 `#vault-app.__component` 挂载；分级关卡校验通过（`/lab/01`…`/lab/15` 全部 200、`/lab/16` 为 404，关卡地图 15 卡 4 章，`/lab/01` 标记通关后首页进度 `已完成 1 / 15`、第 1 章 `1 / 5`、卡片已完成态，重置进度回 0，代码块生成语言标签/行号/语法高亮 token/复制按钮）；17 条注册（`/login*` 8、`/checkout*` 1、`/strict` 2、`/frame` 2、`/tabs-active*` 1、`/tabs-order*` 1、`/vault*` 2）；SDK `health {status:"ok",agents:1,version:"0.2.0"}`；单条 `"enc:Mj82NjUmMWs="`、异步 `"async:5LiW55WMLW9r"`、50 项批量、局部失败 `[true,false,true]`、序列化边界、严格 CSP 的 `INVALID_CODE`、iframe 的 `FUNCTION_NOT_FOUND`、超时 `TIMEOUT/504`、标签页 red/blue/yellow、`ord-e2e-1`/`ord-e2e-2` 签名一致、`vaultRsa` 512 位十六进制随机密文（两次不同、批量 2 项）、`vaultLogin` `{status:200,ok:true,user:"vault-user"}`；靶场后端记录 2 笔订单、2 次登录尝试（demo 成功 + 失败各一）、2 次 RSA 登录尝试（vault-user 成功 + 失败各一）；调用记录 UI 10 行含 `rangeEncrypt`。截图 `tmp/e2e/ui-registrations.png`、`tmp/e2e/ui-logs.png` 已核对。

已验证的运行环境：Linux（Mint），Node v24.22.1，pnpm，Rust 工具链，uv，Chrome for Testing 156（`~/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`，headless + 持久化隔离 profile）。

## 4. 如何重建与重验

```bash
# 1) relay
cd src/relay && cargo test && cargo build --release          # 首次拉 crates 需代理：https_proxy=http://127.0.0.1:7890

# 2) 扩展
cd src/extension && pnpm install && pnpm typecheck && pnpm test && pnpm build

# 3) SDK
cd src/sdk && uv sync && uv run pytest

# 4) 靶场（子模块 + Flask 依赖）
git submodule update --init                            # 克隆主仓库后首次需要；已存在 test/ 时跳过
uv sync --project test                                 # Flask 装进 test/.venv（首次拉包需要时加 https_proxy）

# 5) 全链路 E2E（在仓库根执行）
node scripts/e2e/run_e2e.mjs                           # 期望末尾出现 E2E_OK，退出码 0
#    如无 ms-playwright 缓存 Chromium：E2E_CHROME=/path/to/chrome-for-testing node scripts/e2e/run_e2e.mjs
#    注意：品牌版 Google Chrome ≥137 已移除 --load-extension，不能用于无头 E2E

# 6) 宣传物料（纯代码流水线，产物落 tmp/promo/）
cd scripts/promo && pnpm install
#    旁白合成需 libtv CLI 已登录，且 tmp/promo/tts 已绑定画布（libtv project create/use）
node run_all.mjs --with-tts                            # 全流程（已有截图与旁白缓存则自动跳过）
node run_all.mjs --skip-capture                        # 复用已有截图/旁白，只重做音频/视频/文章/卡片
#    输出：tmp/promo/video/chromeJSRPC-promo-16x9.mp4 / -9x16.mp4 / cover-*.png
#          tmp/promo/article/article.html + article.md + assets/
#          tmp/promo/cards/card-01…07.png + caption.txt

# 7) 手动体验
cd src/relay && ./target/release/jsrpc-relay --listen 127.0.0.1:8899 --token my-secret
uv run --project test python test/server.py --host 127.0.0.1 --port 8787
#    打开 http://127.0.0.1:8787/login（页面/函数/API 目录见 http://127.0.0.1:8787/）
#    打开 Chrome：chrome://extensions 加载 src/extension/dist → 打开控制台 → 设置 relay 地址/Token → 按目录页或 test/README.md 注册函数 → 用 SDK 调用
```

## 5. 已知限制（已在文档中向用户明示）

- 仅注入目标页主 frame，不支持 iframe 内函数。
- `expression` 模式依赖目标页 CSP 允许 `unsafe-eval`（严格 CSP 页面返回 `INVALID_CODE`）；`path` 模式不受影响。
- 页面主线程被同步死循环阻塞时无法真正取消：relay 超时返回 `TIMEOUT`，但页面脚本需自行结束。
- 批量在页面内**顺序** `await` 执行，单项超长会阻塞同批后续项；一批共用同一个超时。
- 参数/返回值均走 JSON：`BigInt`→字符串、`undefined/function/symbol`→`null`、循环引用→该项 `PAGE_SERIALIZATION`。
- relay 默认请求体上限 64MB；relay 本身不终结 TLS，公网需前置支持 WebSocket 的 HTTPS 反向代理（`wss://`）。
- `file://` 页面需用户在扩展详情中开启「允许访问文件网址」。
- 扩展与 SDK 均不自动重试（是否幂等由调用方判断）。
- 默认只支持 Chrome/Chromium ≥116。

## 6. 注意事项与仓库现状备忘

- **测试靶场子模块**：`test/` 指向独立公开仓库 `https://github.com/GitHubNull/chromeJSRPC-range.git`（`main`，仓库内含 Flask 后端与多页页面；主仓库 `.gitmodules` 与 gitlink 固定到具体提交）。修改靶场须在 `test/` 内提交并推送，再在主仓库提交新的 gitlink；克隆主仓库后执行 `git submodule update --init`，靶场依赖用 `uv sync --project test`（只建 `test/.venv`，不污染系统 Python）。
- **Git 仓库**：已于 2026-12-16 初始化并推送到 GitHub 仓库 `GitHubNull/chromeJSRPC`（`main` 分支，首个提交为初始交付；转公开前已将两仓全部提交的作者/提交者邮箱重写为 GitHub noreply）；`tmp/`、`node_modules/`、`dist/`、`target/`、`.venv/` 等产物均已 gitignore；旧 `script/` 空目录已不存在。
- **Python 依赖只在 `src/sdk/.venv`**（uv 管理），未向系统 Python 安装任何包。
- **E2E 依赖**：`scripts/e2e/node_modules`（playwright-core）、`uv`、`src/sdk/.venv`、`test/.venv`（Flask）、Chrome for Testing/Chromium、已构建的 relay 二进制与扩展 `dist/`。
- **`pnpm install` 提示 `Ignored build scripts: esbuild`**：当前不影响 vite/vitest；若构建报找不到 esbuild，执行 `pnpm approve-builds`。
- **vite 构建有 app chunk >500kB 的提示**（PrimeVue + Aura 主题体积导致），仅为警告。
- **协议改动必须三端同步**：`src/extension/src/shared/protocol.ts`、`src/relay/src/protocol.rs`、`src/sdk/chrome_jsrpc/{client,models,errors}.py` + 三端测试 + `doc/ai-guide/architecture.md` 与 usage 文档。
- **单文件 ≤500 行硬上限**：新增代码接近上限时拆分模块。
- **GitHub 发版流水线**：推 `v*` 标签前须同步 `src/relay/Cargo.toml`、`src/extension/package.json`、`src/sdk/pyproject.toml`、`test/pyproject.toml` 四处版本号；两仓均公开，子模块检出默认用 `secrets.SUBMODULE_TOKEN || github.token`，无需配置 secret（若靶场改回私有再配 `SUBMODULE_TOKEN`）；只想构建测试包用 Actions 页 `workflow_dispatch`，不发 Release。公开仓库标准 runner 免费；单次全矩阵发布约 75–100 分钟。
- **宣传物料流水线**：`scripts/promo/` 依赖 `scripts/promo/node_modules`（playwright-core + marked）；旁白由 libtv CLI 生成（`tmp/promo/tts/.libtv/project.json` 绑定画布 `chromeJSRPC 宣传片旁白`，`tmp/promo/audio/vo/vo-manifest.json` 按文案 sha1 缓存）；对外文案须与真实能力一致（iframe 子页不直接支持、expression 依赖 `unsafe-eval` 等），旁白文案单一来源 `scripts/promo/audio/script.mjs`。

## 7. 后续建议（未做，非本期需求）

- 支持 iframe（`allFrames` 或 frame 选择参数）与页面内并行批量（`Promise.all` 选项）。
- 扩展注册项分组/导入导出；调用记录导出。
- relay 可选内置 TLS 或提供 Dockerfile / systemd 单元示例。
- SDK 增加异步批量并发限流辅助、自动重试（带幂等提示）与更多调用示例。
- 版本化 `hello` 兼容能力协商。
