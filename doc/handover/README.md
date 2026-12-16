# 任务交接文档（handover）

> 更新时间：2026-12-16。本文件记录当前完成度、已验证清单、重验步骤、已知限制与后续建议。

## 1. 当前现状

chromeJSRPC 已按需求与批准的实施计划**完整实现**，三端（Chrome MV3 扩展 / Rust relay / Python SDK）、测试、全链路 E2E 与全部文档均已完成，全部门禁通过。

- 调用链路：`Python SDK → HTTP(Bearer) → Rust relay → WebSocket → Chrome MV3 扩展 SW → chrome.scripting.executeScript(world=MAIN) → 页面函数`，结果原路返回。
- 功能：
  - 函数注册（`path` 全局函数路径，无需 eval / `expression` 任意 JS 函数表达式，两模式并存）；
  - relay：多 Agent 连接、按 `agent`（名称或 ID）/函数声明路由、单条与批量（`args` / `items` 互斥）、`tab_id` 与 `timeout_ms` 覆盖、超时/断连/迟到结果处理、统一 JSON 错误信封；
  - 扩展控制台（`app.html`）：函数注册（搜索/增删改/试跑）、调用记录（搜索/分页/清空）、连接设置（地址归一化/Token/Agent 名称/Agent ID 复制/保存并重连）、顶栏实时连接状态；
  - SDK：同步 `JsrpcClient` + 异步 `AsyncJsrpcClient`，`call` / `batch`（`raise_on_error` 两模式、`BatchOutcome`）/ `agents` / `health`，异常体系 `JsrpcError > TransportError | AuthenticationError | RemoteError | BatchError`；
  - E2E：真实 relay + 真实 Chrome for Testing + 真实未打包扩展 + 本地 fixture 页 + `uv run` SDK 断言，截图留档。

## 2. 交付物清单

| 位置 | 内容 |
| --- | --- |
| `src/extension/` | MV3 扩展源码、单测（4 文件 41 例）、`dist/` 构建产物 |
| `src/relay/` | Rust 服务源码、集成测试（15 例）、`target/release/jsrpc-relay` |
| `src/sdk/` | Python SDK 源码、单测（25 例）、`uv.lock`、`.venv/`（本地产物） |
| `scripts/e2e/` | `run_e2e.mjs`、`sdk_check.py`、`fixture/target.html`、`package.json`（`playwright-core`） |
| `scripts/icons/generate_icons.py` | 扩展 16/48/128 图标生成脚本（纯标准库） |
| 根目录 | `README.md`、`AGENTS.md`、`LICENSE`（MIT）、`.gitignore` |
| `doc/usage/` | `quickstart.md`、`extension.md`、`relay.md`、`sdk.md` |
| `doc/ai-guide/` | `README.md`（规范/门禁/坑/修改指引）、`architecture.md`（协议与内部设计事实来源） |
| `doc/legal/` | `disclaimer.md`（法律免责声明） |
| `doc/handover/` | 本文件 |
| `tmp/e2e/` | E2E 产物：`e2e-report.json`、`e2e.log`、`relay.log`、`ui-registrations.png`、`ui-logs.png`、`chrome-profile/`（已 gitignore） |

## 3. 已验证清单（本轮实测结果）

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| relay 测试 | `cd src/relay && cargo test` | 15 passed, 0 failed |
| relay 构建 | `cd src/relay && cargo build --release` | 成功生成 `src/relay/target/release/jsrpc-relay` |
| 扩展类型检查 | `cd src/extension && pnpm typecheck` | vue-tsc 无错误 |
| 扩展单测 | `cd src/extension && pnpm test` | 4 文件 41 passed（url-match 10 / validation 9 / relay-url 9 / page-runner 13） |
| 扩展构建 | `cd src/extension && pnpm build` | `dist/` 含 `manifest.json`、`app.html`、`background.js`（10.78 kB + assets 共享 chunk）、`icons/`、`assets/`（含 CSS 与字体）；仅有 app 主 chunk >500 kB 的提示性警告，不影响运行 |
| SDK 测试 | `cd src/sdk && uv sync && uv run pytest` | 25 passed（同步 16 + 异步 9），无警告 |
| 全链路 E2E | 仓库根 `node scripts/e2e/run_e2e.mjs` | 输出 `E2E_OK`，`tmp/e2e/e2e-report.json` 中 `ok: true` |

E2E 最近一次通过时的 report 摘要：Service Worker `chrome-extension://<id>/background.js`；`agentRegistered: true`；SDK `health {status:"ok",agents:1,version:"0.1.0"}`；`single "enc:Mj82NjUmMWs="`；`encoded "async:5LiW55WMLW9r"`；`batch_count 50`；局部失败 `outcomes [true,false,true]`；异步单条 `"enc:OykjNDl3Mj82NjUmMWg="`；异步批量 10；调用记录 UI 8 行。截图 `tmp/e2e/ui-registrations.png`、`tmp/e2e/ui-logs.png` 已肉眼核对（表格不换行、Toast 不遮顶栏）。

已验证的运行环境：Linux（Mint），Node v24.22.1，pnpm，Rust 工具链，uv，Chrome for Testing 156（`~/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`，headless + 持久化隔离 profile）。

## 4. 如何重建与重验

```bash
# 1) relay
cd src/relay && cargo test && cargo build --release          # 首次拉 crates 需代理：https_proxy=http://127.0.0.1:7890

# 2) 扩展
cd src/extension && pnpm install && pnpm typecheck && pnpm test && pnpm build

# 3) SDK
cd src/sdk && uv sync && uv run pytest

# 4) 全链路 E2E（在仓库根执行）
node scripts/e2e/run_e2e.mjs                                # 期望末尾出现 E2E_OK，退出码 0
#    如无 ms-playwright 缓存 Chromium：E2E_CHROME=/path/to/chrome-for-testing node scripts/e2e/run_e2e.mjs
#    注意：品牌版 Google Chrome ≥137 已移除 --load-extension，不能用于无头 E2E

# 5) 手动体验
cd src/relay && ./target/release/jsrpc-relay --listen 127.0.0.1:8899 --token my-secret
#     打开目标页面 → chrome://extensions 加载 src/extension/dist → 打开控制台 → 设置 relay 地址/Token → 注册函数 → 用 SDK 调用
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

- **非本项目创建的空目录 `script/` 与 `test/`**：仓库根已存在（非本轮创建），按用户要求未使用、未删除，保持原样。
- **Git 仓库**：已于 2026-12-16 初始化并推送到 GitHub 私有仓库 `GitHubNull/chromeJSRPC`（`main` 分支，首个提交为初始交付）；`tmp/`、`node_modules/`、`dist/`、`target/`、`.venv/` 等产物均已 gitignore。
- **Python 依赖只在 `src/sdk/.venv`**（uv 管理），未向系统 Python 安装任何包。
- **E2E 依赖**：`scripts/e2e/node_modules`（playwright-core）、`uv`、`src/sdk/.venv`、Chrome for Testing/Chromium、已构建的 relay 二进制与扩展 `dist/`。
- **`pnpm install` 提示 `Ignored build scripts: esbuild`**：当前不影响 vite/vitest；若构建报找不到 esbuild，执行 `pnpm approve-builds`。
- **vite 构建有 app chunk >500kB 的提示**（PrimeVue + Aura 主题体积导致），仅为警告。
- **协议改动必须三端同步**：`src/extension/src/shared/protocol.ts`、`src/relay/src/protocol.rs`、`src/sdk/chrome_jsrpc/{client,models,errors}.py` + 三端测试 + `doc/ai-guide/architecture.md` 与 usage 文档。
- **单文件 ≤500 行硬上限**：新增代码接近上限时拆分模块。

## 7. 后续建议（未做，非本期需求）

- 支持 iframe（`allFrames` 或 frame 选择参数）与页面内并行批量（`Promise.all` 选项）。
- 扩展注册项分组/导入导出；调用记录导出。
- relay 可选内置 TLS 或提供 Dockerfile / systemd 单元示例。
- SDK 增加异步批量并发限流辅助、自动重试（带幂等提示）与更多调用示例。
- 版本化 `hello` 兼容能力协商。
