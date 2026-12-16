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
├── e2e/run_e2e.mjs            全链路验收（playwright-core 驱动 Chrome for Testing）
├── e2e/sdk_check.py           SDK 验收断言脚本（由 run_e2e.mjs 通过 uv run 调起）
├── e2e/fixture/target.html    演示目标页（window.DemoCrypto）
└── icons/generate_icons.py    纯标准库生成扩展 PNG 图标

doc/                           usage（使用）/ ai-guide（本目录）/ handover（交接）/ legal（法律）
tmp/                           所有临时产物（gitignore，仅 .gitkeep）；e2e 产物在 tmp/e2e/
```

## 2. 目录与文件规范

- 所有源码在 `src/<端>/`；临时文件在 `tmp/`；文档按语义放 `doc/<子目录>/`；脚本在 `scripts/`。
- 根目录仅保留 `README.md`、`AGENTS.md`、`LICENSE`、`.gitignore`（以及非本项目创建的空目录 `script/`、`test/`——保持原样）。
- **单文件 ≤ 500 行（硬上限）**。接近上限就拆模块（当前最大文件：`RegistrationDialog.vue` 约 350 行、`client.py` 约 380 行、`relay_test.rs` 约 365 行）。
- 新依赖须同步 `package.json`/`Cargo.toml`/`pyproject.toml` 与锁文件，并在文档注明。
- 仓库已初始化 Git 并托管于 GitHub（私有仓库 `GitHubNull/chromeJSRPC`，默认分支 `main`）；不要重复 `git init`。

## 3. 构建 / 测试命令与门禁

| 范围 | 命令 | 通过标准 |
| --- | --- | --- |
| relay 单测/集成 | `cd src/relay && cargo test` | 15 passed |
| relay 构建 | `cd src/relay && cargo build --release` | 生成 `target/release/jsrpc-relay` |
| 扩展类型检查 | `cd src/extension && pnpm typecheck` | 无输出/退出码 0 |
| 扩展单测 | `cd src/extension && pnpm test` | 4 文件 41 passed |
| 扩展构建 | `cd src/extension && pnpm build` | `dist/` 含 `manifest.json`、`app.html`、`background.js`、`icons/`、`assets/` |
| SDK | `cd src/sdk && uv sync && uv run pytest` | 25 passed |
| 全链路 E2E | 仓库根 `node scripts/e2e/run_e2e.mjs` | 日志出现 `E2E_OK`，`tmp/e2e/e2e-report.json` 中 `ok: true` |

环境注意：

- 拉取 Rust crates / 首次下载依赖需要代理时：`https_proxy=http://127.0.0.1:7890 cargo ...`（不要把代理写进仓库配置）。
- `pnpm install` 可能提示 `Ignored build scripts: esbuild`，目前不影响 vite/vitest 运行；若某天构建报找不到 esbuild 二进制，执行 `pnpm approve-builds`。
- E2E 需要可加载未打包扩展的浏览器：脚本按 `E2E_CHROME` → `~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome`（取最大版本）→ 系统 chromium/google-chrome 的顺序查找。**品牌版 Google Chrome ≥137 已移除 `--load-extension` 支持**，只能用手动加载或 Chrome for Testing / Chromium。
- Python 依赖只装进 `src/sdk/.venv`（uv 管理），不要用全局 pip 安装。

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

- `run_e2e.mjs` 启动真实 relay（`--listen 127.0.0.1:<free port>`，随机 token）与 fixture 静态服务，用 `chromium.launchPersistentContext(profileDir, { executablePath, headless: true, args: ['--disable-extensions-except=<dist>', '--load-extension=<dist>', ...] })` 加载 `src/extension/dist`，隔离 profile 在 `tmp/e2e/chrome-profile`（每次启动前删除）。
- 通过 UI 真实交互完成配置：设置页填 `#set-relay` / `#set-token` 点击「保存并重连」→ 等顶栏出现「已连接 relay」；「函数注册」弹窗保存三条注册（path、expression、抛错函数各一）→ 轮询 relay `/api/v1/agents` 等到三个函数出现 → `uv run --project src/sdk python scripts/e2e/sdk_check.py ...` → 校验调用记录页显示 `demoEncrypt` → 截图 `tmp/e2e/ui-*.png`。
- 改 UI 文案/结构时需同步脚本里的选择器（`getByRole('tab', { name: /.../ })`、`#reg-name` 等）。PrimeVue `Tabs` 会保留非激活面板在 DOM 中，定位表格内容要用 `.p-datatable-tbody:visible` 或 `:visible` 限定，避免 strict mode 冲突。
- 失败时脚本会把 `tmp/e2e/relay.log` 尾部打进日志。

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
12. **Git 仓库**：已于 2026-12-16 初始化并推送至私有仓库 `GitHubNull/chromeJSRPC`（`main` 分支）；后续改动按正常 PR/提交习惯管理。

## 6. 文档同步清单

改动后按影响更新：

- 根 `README.md`：架构/目录/快速开始变更；
- `doc/usage/`：面向使用者的行为、参数、错误码、界面变化；
- `doc/ai-guide/`（本文件与 `architecture.md`）：内部结构、协议、坑；
- `doc/handover/README.md`：每轮收尾时更新现状、已验证清单、待办与限制。

收尾回复里如实写清：改了什么、跑了哪些门禁、结果如何、还有哪些未覆盖。
