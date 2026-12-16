# AI 开发维护规范（ai-guide）

面向后续接手本仓库的 AI 代理与开发者。配合 [AGENTS.md](../../AGENTS.md)（硬性规则）与 [architecture.md](architecture.md)（协议与实现细节）阅读。

## 1. 仓库地图与代码入口

```
src/extension/                 Chrome MV3 扩展（TS + Vue3 + Vite + PrimeVue 4）
├── public/manifest.json       MV3 清单：background.js (module)、options_ui=app.html、权限
├── public/icons/              16/48/128 图标（scripts/icons/generate_icons.py 生成）
├── app.html                   控制台页面入口（Vite 多入口之一）
├── vite.config.ts             双入口：app.html → assets/*；src/background/index.ts → background.js
├── vitest.config.ts           node 环境单测（tests/**/*.test.ts）
├── src/main.ts                Vue 应用入口（PrimeVue + Aura 主题、ToastService、ConfirmationService）
├── src/App.vue                顶栏（连接状态）+ 三页签
├── src/shared/                纯逻辑/类型（可被 background 与 UI 共用，单测覆盖）
│   ├── protocol.ts            全部消息与数据结构类型
│   ├── storage.ts             chrome.storage.local 读写、默认值、日志串行写
│   ├── url-match.ts           Chrome match pattern → RegExp、校验
│   ├── relay-url.ts           relay 地址归一化、构造带查询参数的 WS URL
│   └── validation.ts          注册表单校验与清洗
├── src/background/            Service Worker（MV3）
│   ├── index.ts               事件监听：onInstalled/onStartup/alarms/action.onClicked/onMessage/storage.onChanged
│   ├── ws-client.ts           RelayConnection：连接、hello、ping、重连退避、状态写 storage
│   ├── dispatcher.ts          选标签页、超时、注入执行、写调用记录、组织结果
│   └── page-runner.ts         注入页面的自包含执行器 pageRunner + invokeInPage
├── src/ui/                    控制台前端
│   ├── format.ts              时间/ID/截断等展示格式化
│   ├── styles.css             全局样式
│   └── components/            RegistrationsTab / RegistrationDialog / LogsTab / SettingsTab
└── tests/                     url-match / validation / relay-url / page-runner 单测

src/relay/                     Rust 转发服务（crate 名 jsrpc-relay）
├── Cargo.toml
├── src/main.rs                启动、日志、优雅退出
├── src/config.rs              clap CLI + 环境变量
├── src/lib.rs                 模块导出 + build_app
├── src/protocol.rs            HTTP/WS 消息结构（serde）
├── src/error.rs               ApiError 与 agent 错误码 → HTTP 状态映射
├── src/state.rs               AppState：agents 注册表、pending 表、resolve_agent 路由
├── src/agent_ws.rs            /ws/agent 握手与连接循环
├── src/http.rs                /health、/api/v1/agents、/api/v1/call
└── tests/                     集成测试（relay_test.rs + common/mod.rs 假 Agent 夹具）

src/sdk/                       Python SDK（包 chrome_jsrpc）
├── pyproject.toml             hatchling；依赖 httpx；dev 依赖 pytest / pytest-asyncio（asyncio_mode=auto）
├── chrome_jsrpc/
│   ├── __init__.py            公开导出
│   ├── client.py              _Config、请求/响应解析辅助、JsrpcClient、AsyncJsrpcClient
│   ├── errors.py              JsrpcError / TransportError / AuthenticationError / RemoteError / BatchError
│   └── models.py              BatchOutcome / AgentInfo / AgentFunction / Health
└── tests/                     test_client.py（同步）、test_async_client.py（异步，MockTransport）

scripts/
├── e2e/run_e2e.mjs            全链路验收编排（playwright-core 驱动 Chrome for Testing）
├── e2e/lib/harness.mjs        日志/等待/端口/进程/relay 与靶场 Flask 服务启动/Chrome 查找
├── e2e/lib/browser.mjs        无头 Chrome + 扩展启动、控制台 UI 操作（连接配置、新增注册）
├── e2e/lib/scenario.mjs       靶场页面与 17 条注册目录、页面前置校验（含 /vault 挂载模拟）、verifyLabs 关卡校验
├── e2e/lib/tabs.mjs           chrome.tabs 查询/激活与标签页状态准备（active、lastAccessed）
├── e2e/sdk_check.py           SDK 验收断言（由 run_e2e.mjs 通过 uv run 调起，含后端交互/边界）
├── e2e/range_expect.py        靶场确定性算法与期望值的 Python 复算
├── icons/generate_icons.py    纯标准库生成扩展 PNG 图标
└── docs/                      使用教程导出（package.json 仅依赖 marked；build_tutorial.mjs + tutorial.css）

.github/workflows/release.yml  GitHub 自动编译打包发布流水线（tag v* 自动发版；workflow_dispatch 仅构建 artifacts）

test/                          git 子模块 GitHubNull/chromeJSRPC-range：Flask 测试靶场（分级闯关 + 自由沙盒）
├── server.py                  Flask 页面路由（含 /lab/<n>、404）+ JSON API + session + 内存记录 + 仅 /strict 的 CSP 响应头
├── levels.py / levels_ch1..4.py  4 章 15 关的关卡内容（简报/知识点/步骤/验收/提示/参考解法）
├── templates/                 index（关卡地图）/lab/notfound/login/checkout/strict/frame/frame-child/tabs/vault
├── static/js/                 range-crypto.js、app.js、vault.js、progress.js（localStorage 进度）、code-highlight.js（零依赖高亮）、lab.js（代码块增强）
├── static/{style,base,components,pages,lab,code}.css  样式入口（@import 聚合）与分文件（各 ≤500 行，暖调编辑风）
├── pyproject.toml / uv.lock   Flask 依赖（uv 管理，venv 建在 test/.venv）
└── README.md                  靶场使用说明、关卡表、函数/API 目录、固定向量与 E2E 契约

doc/                           usage（使用）/ ai-guide（本目录）/ handover（交接）/ legal（法律）
tmp/                           所有临时产物（gitignore，仅 .gitkeep）；e2e 产物在 tmp/e2e/
```

## 2. 目录与文件规范

- 所有源码在 `src/<端>/`；临时文件在 `tmp/`；文档按语义放 `doc/<子目录>/`；脚本在 `scripts/`。
- `test/` 是独立裸仓库之外的 **git 子模块**（`GitHubNull/chromeJSRPC-range`），整体就是靶场仓库根：不要把主仓库源码/文档放进去；修改靶场需在 `test/` 内单独提交并推送，再在主仓库提交新的 gitlink；克隆主仓库后先 `git submodule update --init`。靶场的 Python 依赖只装进 `test/.venv`（`uv sync --project test`），不装系统 Python。
- 根目录仅保留 `README.md`、`AGENTS.md`、`LICENSE`、`.gitignore`（以及子模块挂载点 `test/`）。
- **单文件 ≤ 500 行（硬上限）**。接近上限就拆模块（当前最大文件：`RegistrationDialog.vue` 约 350 行、`client.py` 约 380 行、`relay_test.rs` 约 365 行；E2E 已拆为 `scripts/e2e/lib/*.mjs`）。
- 新依赖须同步 `package.json`/`Cargo.toml`/`pyproject.toml` 与锁文件，并在文档注明（靶场 Flask 依赖在 `test/pyproject.toml` + `test/uv.lock`）。
- 仓库已初始化 Git 并托管于 GitHub（公开仓库 `GitHubNull/chromeJSRPC`，默认分支 `main`）；不要重复 `git init`。

## 3. 构建 / 测试命令与门禁

| 范围 | 命令 | 通过标准 |
| --- | --- | --- |
| relay 单测/集成 | `cd src/relay && cargo test` | 15 passed |
| relay 构建 | `cd src/relay && cargo build --release` | 生成 `target/release/jsrpc-relay` |
| 扩展类型检查 | `cd src/extension && pnpm typecheck` | 无输出/退出码 0 |
| 扩展单测 | `cd src/extension && pnpm test` | 4 文件 41 passed |
| 扩展构建 | `cd src/extension && pnpm build` | `dist/` 含 `manifest.json`、`app.html`、`background.js`、`icons/`、`assets/` |
| SDK | `cd src/sdk && uv sync && uv run pytest` | 25 passed |
| 全链路 E2E | 仓库根 `node scripts/e2e/run_e2e.mjs`（前置：`git submodule update --init` 与 `uv sync --project test`） | 日志出现 `E2E_OK`，`tmp/e2e/e2e-report.json` 中 `ok: true`（含靶场后端记录断言） |
| 使用教程导出 | `npm --prefix scripts/docs ci && node scripts/docs/build_tutorial.mjs --out tmp/tutorial` | 生成 `chrome-jsrpc-tutorial-<ver>.{md,html}` 与 `manifest.json`，HTML/Markdown 内部锚点均可解析；CI 另用无头 Chrome 打印 PDF |
| 发布工作流静态检查 | `actionlint .github/workflows/release.yml` | 0 error / 0 warning（actionlint 二进制可放 `tmp/tools/`） |

环境注意：

- 拉取 Rust crates / 首次下载依赖需要代理时：`https_proxy=http://127.0.0.1:7890 cargo ...`（不要把代理写进仓库配置）。
- `pnpm install` 可能提示 `Ignored build scripts: esbuild`，目前不影响 vite/vitest 运行；若某天构建报找不到 esbuild 二进制，执行 `pnpm approve-builds`。
- E2E 需要可加载未打包扩展的浏览器：脚本按 `E2E_CHROME` → `~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome`（取最大版本）→ 系统 chromium/google-chrome 的顺序查找。**品牌版 Google Chrome ≥137 已移除 `--load-extension` 支持**，只能用手动加载或 Chrome for Testing / Chromium。
- Python 依赖只装进 `src/sdk/.venv`（uv 管理），不要用全局 pip 安装；靶场 Flask 依赖同理只装进 `test/.venv`（`uv sync --project test`）。

## 4. 修改指引与影响面

### 4.1 改协议（最重要）

协议的唯一事实来源分散在三处，必须**同时修改**：

1. `src/extension/src/shared/protocol.ts`（TS 类型）
2. `src/relay/src/protocol.rs`（Rust serde 结构，注意 `#[serde(tag = "type", rename_all = "snake_case")]` 与 `skip_serializing_if`）
3. `src/sdk/chrome_jsrpc/{client,models,errors}.py`（Python 解析与异常）

并同步：`doc/ai-guide/architecture.md`、`doc/usage/{relay,sdk,extension}.md`、三端测试（relay_test.rs / extension tests / sdk tests）、必要时 quickstart。

### 4.2 扩展

- **页面执行逻辑**只在 `src/background/page-runner.ts` 的 `pageRunner` 内改。它通过 `chrome.scripting.executeScript({func: pageRunner, args: [payload]})` 序列化后注入页面，**必须完全自包含**：不能引用模块级常量/导入/闭包变量，否则注入后报 `ReferenceError`。改完补 `tests/page-runner.test.ts`（node 环境直接调用 `pageRunner` 并解析返回 JSON 字符串）。
- **注册模型/校验**：`src/shared/validation.ts` 与 `protocol.ts` 的 `Registration`，以及 `RegistrationDialog.vue` 表单。
- **连接/重连/状态**：`src/background/ws-client.ts`。改重连逻辑时注意 `generation` 计数与 `connecting` 守卫，保证旧 socket 的回调不会污染新状态；新字段加入 `ConnectionStatus` 时同步 `SettingsTab.vue`/`App.vue`。
- **UI**：`App.vue` + `src/ui/components/*.vue`。PrimeVue 4 组件按需从 `primevue/<name>` 导入（如 `primevue/button`、`primevue/selectbutton`、`primevue/fieldset`、`primevue/iconfield`、`primevue/inputicon`），主题来自 `@primeuix/themes/aura`（在 `main.ts` 注册）。当前 `Toast` 位于 `bottom-right`，避免遮挡顶栏连接状态。`computed`/事件流依赖 `chrome.storage.onChanged`，新页签记得监听并在 `onUnmounted` 移除。
- **新增权限**要改 `public/manifest.json` 并更新 `doc/usage/extension.md` 权限表。

### 4.3 relay

- **路由规则**在 `src/relay/src/state.rs::resolve_agent`；`AgentHandle` 保存出站 `mpsc::Sender<String>`，`PendingCall` 保存 `conn_id` 与 `oneshot::Sender`。
- **错误码 → HTTP 状态**在 `src/relay/src/error.rs::agent_code_status`，新增错误码时同步 SDK 文档表与 relay 测试。
- **HTTP 处理**在 `src/relay/src/http.rs`：手动 `Bytes` 解析 JSON（为了返回统一 JSON 错误信封），`DefaultBodyLimit` 限制体积；`call` 里先 `resolve_agent` → `add_pending` → 下发 → `tokio::time::timeout` 等待 → 取出结果/映射错误；发送失败要 `take_pending` 清理。
- **WS 处理**在 `src/relay/src/agent_ws.rs`：token 在 upgrade 前校验（失败返回 401）；`conn_id` 为每连接唯一 ID；读循环处理 `hello/result/ping`（`ping` 用 `try_send` 避免阻塞）；连接退出时 `unregister_agent` 让所有 pending 以 `AGENT_DISCONNECTED` 失败，并等待写任务退出（最多 1s 后 abort）。
- 集成测试夹具在 `tests/common/mod.rs`：`TestServer` + `FakeAgent`（tokio-tungstenite 连真实路由），新增场景优先复用它。

### 4.4 SDK

- 同步与异步两套客户端逻辑在 `client.py` 中通过模块级纯函数共享（`_build_call_body`、`_check_response`、`_parse_single`、`_parse_batch`、`_finish_batch`、`_parse_agents`、`_parse_health`），**新增能力时改共享辅助函数，避免两套实现漂移**。
- 错误映射：HTTP 401 或 `code=="UNAUTHORIZED"` → `AuthenticationError`；其它非 2xx/`ok!=true` → `RemoteError(code, message, status_code)`；网络/超时/非 JSON/结构不符 → `TransportError`。
- `batch` 返回类型随 `raise_on_error` 变化（`list[Any]` 或 `list[BatchOutcome]`），文档与类型标注保持一致。
- 测试用 `httpx.MockTransport`（sync handler 对 AsyncClient 同样有效），不要连真实网络。

### 4.5 E2E 脚本

- 靶场是位置在 `test/` 的子模块（`GitHubNull/chromeJSRPC-range`）：`server.py` 是 Flask 后端，提供页面（`/login`、`/checkout`、`/strict`、`/frame`、`/tabs-active`、`/tabs-order`、进阶 `/vault`）与 JSON API（`/api/health`、`/api/login`、`/api/logout`、`/api/me`、`/api/orders`、`/api/vault/login`、`/api/records`、`/api/reset`）；页面函数定义在 `static/js/{range-crypto,app,checkout,strict,frame,frame-child,tabs,vault}.js`（`vault.js` 内含组件闭包 + 2048 位 RSA PKCS#1 v1.5 实现，页面不把函数挂到 `window`，仅提供 DOM 调试句柄 `#vault-app.__component`）；确定性算法与固定向量见 `test/README.md`。
- `run_e2e.mjs` 只做编排：`lib/harness.mjs`（端口/等待/日志、启动 relay 与靶场服务 `uv run --project test python test/server.py --host 127.0.0.1 --port <free>`、Chrome 查找、子模块缺失提示）；`lib/browser.mjs`（无头持久化 Chrome 加载 `src/extension/dist`、扩展控制台 UI 配置连接/新增注册）；`lib/scenario.mjs`（靶场页面与 17 条注册目录、打开各页并校验命名空间、`StrictCrypto.evalBlocked === true`、iframe 子 frame 独有 `childOnly`、tabs slot；`/vault` 先确认 window 上无全局入口，再以 `window.__jsrpcTarget = #vault-app.__component` 模拟断点挂载；`verifyLabs` 检查 `/lab/01`…`/lab/15` 全部 200、`/lab/16` 404、关卡地图 15 卡 4 章、通关标记/章节进度/卡片态/重置进度，以及关卡页代码块的语言标签、行号、高亮 token 与复制按钮）；`lib/tabs.mjs`（从扩展页 `chrome.tabs.query({})` 取 tab id、`chrome.tabs.update` 摆好 red active / yellow 最新 `lastAccessed` 并轮询确认）。
- 分级关卡：首页 `/` 是关卡地图，`/lab/01`…`/lab/15` 渲染 `templates/lab.html`；关卡内容在 `levels_ch1.py`…`levels_ch4.py`（`levels.py` 汇总 + `get_level`），改关卡只改这些内容文件即可；新增关卡要同步 `scripts/e2e/lib/scenario.mjs::verifyLabs` 中的页数/关卡数断言与 `test/README.md`。进度存浏览器 `localStorage` 键 `jsrpc-range-progress-v1`（进度条、关卡卡 `is-done`、章节计数、lab 按钮状态由 `progress.js` 统一刷新）。代码块写在关卡内容里用 `<pre data-lang="python|javascript|json|conf|bash|html|text">`，`lab.js` 会替换为 `.code-block`（`.code-head` 语言标签 + 行数 + `.copy-btn`、`.code-gutter` 行号栏、`.code-pre .hl-*` 语法高亮、`.code-scroll` 限高滚动区）；高亮规则在 `code-highlight.js`（sticky 正则逐词法扫描，未知语言自动探测，纯文本安全转义），样式在 `code.css`。暖调视觉样式分布在 `base.css`（主题/顶栏）、`components.css`（hero/卡片/表格/徽标）、`pages.css`（表单与沙盒组件/通用列表）、`lab.css`（关卡地图与关卡页）、`code.css`（代码块与 token 配色）。
- 注册全部走 UI 弹窗（URL 模式写主机+路径、不写端口）：`/login*` 8 条（rangeEncrypt / rangeEncryptAsync / rangeCheckedDiv / rangeRejectAsync / rangeDelay / rangeSerialize / authLogin / authMe）、`/checkout*` 1 条（checkoutSubmit）、`/strict` 2 条（strictTag path、strictExpr expression）、`/frame` 2 条（frameWhere、frameChildOnly）、`/tabs-active*` 与 `/tabs-order*` 各 1 条（tabActive、tabOrder）、`/vault*` 2 条（vaultRsa path `__jsrpcTarget.rsaPassword`、vaultLogin path `__jsrpcTarget.submitLogin`）。
- `sdk_check.py` 通过 `uv run --project src/sdk` 运行，期望值来自同目录 `range_expect.py`：health/agents（17 个函数）、会话流程（`authMe` 未登录→`authLogin` 成功→`authMe` 命中 Cookie→错密码 401）、单条/50 项批量、`rangeCheckedDiv` 局部失败与 `BatchError`、`rangeRejectAsync` PAGE_ERROR、`rangeSerialize` 各边界（undefined/func/symbol→null、bigint→字符串、mixed、unicode、circular→PAGE_SERIALIZATION）、严格 CSP（strictTag 成功、strictExpr INVALID_CODE）、iframe（frameWhere=top、frameChildOnly FUNCTION_NOT_FOUND）、标签页（默认 red、`tab_id` blue、不存在的 tab_id TAB_NOT_FOUND、tabOrder=yellow）、超时（`rangeDelay` + `timeout_ms=300` → TIMEOUT 504 后恢复正常）、`checkoutSubmit` 签名下单、`vaultRsa`（512 位十六进制、随机填充两次不同、批量 2 项）、`vaultLogin`（后端返回 `{status:200,ok:true,user:"vault-user"}`）、未注册函数 404、异步客户端（单条/批量/下单/局部失败）。
- SDK 验收后 `run_e2e.mjs` 直接请求靶场 `GET /api/orders` 与 `GET /api/records`，并用 SDK 返回的错误 RSA 密文 POST `/api/vault/login`（期望 401）：核对两笔订单（`ord-e2e-1`、`ord-e2e-2`）及签名与 SDK 返回值一致、登录尝试含 demo 成功与失败各一次、`vaultLogins` 含 `vault-user` 成功与失败各一次；再断言调用记录 UI 含 `rangeEncrypt` 并截图。失败时把 `tmp/e2e/relay.log` 与 `tmp/e2e/range.log` 尾部打进日志。
- 改 UI 文案/结构时需同步 `lib/browser.mjs` 的选择器（`getByRole('tab', { name: /.../ })`、`#reg-name` 等）。PrimeVue `Tabs` 会保留非激活面板在 DOM 中，定位表格内容要用 `.p-datatable-tbody:visible` 或 `:visible` 限定，避免 strict mode 冲突。

### 4.6 发版流水线与教程导出

- `.github/workflows/release.yml`：仅响应 `push` `v*` 标签与 `workflow_dispatch`，顶层 `permissions: contents: read`（仅 `release` job 升为 `contents: write`）。
- 子模块检出：两仓库均公开，`validate` 与 `build-range` 用 `token: ${{ secrets.SUBMODULE_TOKEN || github.token }}` + `submodules: recursive` 检出靶场；默认走公开匿名/内置 token 无需配置，若靶场改回私有再配 `SUBMODULE_TOKEN`；不依赖 git `insteadOf` 改写。
- 版本门禁：`validate` 读取 `src/relay/Cargo.toml`、`src/extension/package.json`、`src/sdk/pyproject.toml`、`test/pyproject.toml` 四处版本号并要求一致；tag 触发时额外校验严格 SemVer（剥离 `+build` 后比对，带 `-` 标记 prerelease），不一致直接失败。
- relay 矩阵：`ubuntu-latest`、`windows-latest`、`macos-26`（arm64）、`macos-26-intel`（x86_64）；Linux 跑 `cargo test` 门禁，各平台编译后运行 `--help` 冒烟并分别打 `.tar.gz` / `.zip`。
- 教程导出：`scripts/docs/build_tutorial.mjs` 以 `doc/usage/{quickstart,extension,relay,sdk}.md` + `doc/legal/disclaimer.md` 为单一来源，重写跨文档链接为 `#cN-...` 锚点，输出合成 Markdown 与内嵌 `tutorial.css` 的自包含 HTML；PDF 由 CI 安装 `fonts-noto-cjk` 后用预装 `google-chrome --headless=new --print-to-pdf` 生成。修改后必须跑 `actionlint`、提取 `run:` 块做 `bash -n` 与 `validate` 模拟，并在 `tmp/` 下本地实跑打包与 PDF 打印。

## 5. 常见坑（务必知道）

1. **MV3 Service Worker 休眠**：WS 连接依赖 SW 存活，双保险 = 每 20s 发 JSON `ping` + `chrome.alarms` 0.5 分钟周期唤醒（`ensureConnected()`：OPEN 则 ping，否则触发重连）。不要在 SW 顶层用 `setInterval` 唯一保活。
2. **`executeScript` + MAIN world**：页面环境拿不到扩展上下文；返回值必须可被 scripting 序列化。本项目的做法是 `pageRunner` 返回 **JSON 字符串**（`'{"results":[...]}'`），SW 侧再 `JSON.parse`，从而规避 BigInt/undefined/跨上下文对象等边界问题。
3. **CSP**：expression 模式依赖页面 `unsafe-eval`；path 模式完全不用 eval。错误信息里对 `INVALID_CODE` 给出了 CSP 提示。
4. **页面 JS 阻塞不可取消**：同步死循环时 `executeScript` 的 Promise 永不 resolve，SW 侧 `Promise.race` 超时只是放弃等待（记得 `work.catch(() => undefined)` 防止未处理拒绝），relay 超时返回 `TIMEOUT`。
5. **重连竞态**：`RelayConnection` 用 `generation` 递增使旧 socket 的事件失效；`closeSocket()` 先移除 handlers 再 close；`connecting` 守卫防止重复建连；`scheduleReconnect` 仅在当前 generation 生效。
6. **配置变更触发重连的过滤**：`storage.onChanged` 里只有 `relayUrl`/`token`/`agentName` 真正变化才 `reloadConfig()`，避免 `getConfig()` 首次生成 `agentId` 写回 storage 导致自触发循环。
7. **日志并发写丢失**：`appendLog` 用模块级 Promise 链（`logChain`）串行化 read-modify-write；调用记录上限 200 条。
8. **relay 的 token 在 WS 查询串**：浏览器 WebSocket API 不能设置自定义头；token 校验必须在 upgrade 前完成（`ws_handler` 返回 401），且日志里不要打印 token。
9. **relay 超时后的迟到结果**：`take_pending` 已移除条目，迟到 `result` 会被忽略（`handle_text` 中 `None` 分支），不要当成错误。
10. **严格 CSP / 文件页**：`file:///*` 需要用户在扩展详情里允许「允许访问文件网址」（Chrome 默认关闭），否则无法注入 file 页面；E2E 使用本地 HTTP 服务规避。
11. **无头 Chrome 加载扩展**：需要 Chrome for Testing / Chromium（≥ 116）；用 Playwright `launchPersistentContext` + `--disable-extensions-except`/`--load-extension`；Playwright strict mode 下注意隐藏面板造成的重复 locator。
12. **Git 仓库与子模块**：主仓库托管于公开仓库 `GitHubNull/chromeJSRPC`（`main`），`test/` 是指向公开仓库 `GitHubNull/chromeJSRPC-range` 的 git 子模块。改靶场须在 `test/` 内提交并推送，再在主仓库提交新的 gitlink；克隆主仓库后先 `git submodule update --init`，并 `uv sync --project test` 准备靶场 Flask 依赖（只装 `test/.venv`）。
13. **靶场 CSP / 编码 / RSA 约定**：严格 CSP 仅对 `/strict` 以响应头下发（无 `unsafe-eval`），E2E 断言 path 成功、expression `INVALID_CODE`，不断言 CSP 报错文案；登录 cipher 不带 `enc:` 前缀（服务端解码裸 Base64）；订单 `amount` 只接受整数或字符串（保证 JS `String(amount)` 与 Python 复算一致）。确定性算法的固定向量同时写在 `test/README.md`、`test/static/js/range-crypto.js` 与 `scripts/e2e/range_expect.py`。`/vault` 的 RSA 用测试专用 2048 位密钥（JS BigInt + `crypto.getRandomValues` 随机 PS、Flask `pow(c,d,n)` 解密），密文随机不可复算，只断言 512 位十六进制/两次不同/后端解密结果；E2E 模拟断点挂载：先校验 `window` 无入口，再执行 `window.__jsrpcTarget = document.querySelector('#vault-app').__component`。
14. **E2E 标签页状态**：`lib/tabs.mjs` 通过扩展控制台页的 `chrome.tabs.query/update` 摆好 `red` 活动、`yellow` 最新 `lastAccessed` 并轮询确认后才运行 `sdk_check.py`；不要用 `sleep` 或 Playwright `bringToFront` 猜测时序。17 条注册经 UI 弹窗创建约需 18s，属正常。
15. **关卡内容与进度**：关卡正文含 HTML 片段（`<pre>` 内常有多行 Python），在 `levels_ch*.py` 里多行片段必须用三引号字符串；`levels_ch*.py` 接近 500 行时按章节拆分，不要合并进单个大文件。进度只依赖 `localStorage` 与 DOM 约定（`[data-progress-summary]`、`[data-progress-bar]`、`.level-card[data-level]`、`[data-chapter]`、`[data-chapter-progress]`、`[data-lab-toggle]`、`[data-progress-reset]`），改模板结构需同步 `progress.js` 与 `verifyLabs`。宽松页面可用内联样式；`/strict` 页面 CSP 无 `unsafe-eval` 且 `style-src 'self'`，模板不得出现内联脚本或 `style=` 属性。

## 6. 文档同步清单

改动后按影响更新：

- 根 `README.md`：架构/目录/快速开始变更；
- `doc/usage/`：面向使用者的行为、参数、错误码、界面变化；
- `doc/ai-guide/`（本文件与 `architecture.md`）：内部结构、协议、坑；
- `doc/handover/README.md`：每轮收尾时更新现状、已验证清单、待办与限制。

收尾回复里如实写清：改了什么、跑了哪些门禁、结果如何、还有哪些未覆盖。
