![chromeJSRPC 宣传横幅](doc/assets/readme-banner.png)

# chromeJSRPC

远程调用目标 PC 浏览器网页里已有 JS 函数的工具套件，面向**加密 / 编码类函数的远程单条与批量调用**（例如把目标网页里的 AES 加密、签名、Base64/URL 编码逻辑通过一个 HTTP 接口暴露给调用方）。

> 仅限**已授权的测试目标与合法用途**，使用前请阅读 [法律免责声明](doc/legal/disclaimer.md)。

## 调用链

```
调用方 (Python SDK)
   │  HTTP  POST /api/v1/call   (Bearer token, JSON: args 单条 / items 批量)
   ▼
Rust 转发服务 (jsrpc-relay)
   │  WebSocket  /ws/agent?token=..&agent_id=..&name=..&version=..
   ▼
Chrome MV3 扩展 (chromeJSRPC Bridge)
   │  chrome.scripting.executeScript({ world: 'MAIN' })
   ▼
目标页面 JS 上下文 (window.AppCrypto.encrypt ...)
```

- **批量一次往返**：一批数据在一次 HTTP 请求中发给 relay，扩展在页面内按顺序逐项执行，结果一次性返回（`items: [[arg...], ...]`）。
- **两种注册方式**：
  - `path`（全局函数路径，如 `AppCrypto.encrypt`）：按点分路径取值并调用，**不需要 eval**，兼容严格 CSP 页面，方法会保留 `this` 绑定；
  - `expression`（JS 函数表达式，如 `async (data, key) => window.AppCrypto.encrypt(data, key)`）：灵活，可写组合逻辑，但要求目标页允许 `unsafe-eval`。
- **调用方与 relay / 浏览器可以不在同一台机器**：relay 是唯一对外入口；扩展主动向外连 relay，不需要开放入站端口。

## 界面预览

Chrome 扩展控制台（点击工具栏上的 chromeJSRPC 图标打开的 `app.html`）把函数注册、调用记录与连接设置集中在一个界面里，以下均为真实运行截图。

### 连接设置

![Chrome 扩展控制台 · 连接设置](doc/assets/screenshots/console-settings.png)

填入 Relay 地址（`ws://` 或 `wss://`，只填主机端口会自动补全 `/ws/agent`）、Token、Agent 名称与自动生成的 Agent ID；顶栏实时显示连接状态，修改后「保存并重连」。多台测试机可连同一 relay，在 SDK 中按 Agent 名称 / ID 路由。

### 函数注册

![Chrome 扩展控制台 · 函数注册](doc/assets/screenshots/console-registrations.png)

统一管理所有页面函数：按函数名 / 描述 / URL 模式搜索，查看调用方式（**函数路径** / **表达式**）、URL 匹配模式与目标；支持编辑、删除与手动刷新。测试靶场共 17 条注册，覆盖批量、失败隔离、严格 CSP、多标签页、iframe 边界与闭包 RSA 等场景。

### 新增注册弹窗

![Chrome 扩展控制台 · 新增注册弹窗](doc/assets/screenshots/console-registration-dialog.png)

一次填完函数名称、目标页面 URL 匹配模式、调用方式（**全局函数路径**免 eval，或 **JS 函数表达式**）、页面函数路径与可选描述；底部可直接选目标标签页、填 JSON 参数「试跑」，不经过 relay 用当前表单配置验证效果。

### 调用记录

![Chrome 扩展控制台 · 调用记录](doc/assets/screenshots/console-invoke-logs.png)

每次远程调用的观测面板：时间、来源、函数、方式、条数、耗时、成功 / 失败状态与结果预览（最多保留最近 200 条，可搜索、刷新、清空）。失败项展示错误码与原因（如 `PAGE_ERROR: Error: zero not allowed`），其余批次结果照常返回。

## 目录结构

```
chromeJSRPC/
├── README.md                 # 本文件：项目说明与导航
├── AGENTS.md                 # AI 代理协作入口（必读规则）
├── LICENSE                   # MIT 开源协议
├── src/
│   ├── extension/            # 端一：Chrome MV3 插件（TypeScript + Vue3 + Vite + PrimeVue 4.x）
│   ├── relay/                # 端二：Rust 转发服务（Cargo 工程 jsrpc-relay，axum + tokio）
│   └── sdk/                  # 端三：Python SDK（包名 chrome_jsrpc，uv 管理，httpx）
├── doc/
│   ├── usage/                # 使用教程：quickstart / extension / relay / sdk
│   ├── ai-guide/             # 给 AI 的开发维护规范与协议架构说明
│   ├── handover/             # 任务交接文档（现状、验收、限制、后续）
│   ├── legal/                # 法律免责声明
│   └── assets/               # README 宣传横幅与扩展控制台界面截图（screenshots/）等静态图片
├── scripts/
│   ├── e2e/                  # 端到端验收脚本（playwright-core）+ 靶场断言（lib/、sdk_check.py、range_expect.py）
│   ├── icons/                # 扩展图标生成脚本（纯标准库 PNG 生成）
│   ├── docs/                 # 使用教程导出（md + 自包含 HTML / PDF）
│   └── promo/                # 宣传物料纯代码流水线：真栈截图采集、横竖版视频、文章、抖音图文卡片、README 横幅（产物在 tmp/promo/）
├── test/                     # 测试靶场 git 子模块（GitHubNull/chromeJSRPC-range）：Flask 后端 + 多页靶场
└── tmp/                      # 临时文件：e2e 日志 / Chrome profile / scratch（已 gitignore）
```

> 克隆仓库后先初始化子模块与靶场依赖：`git submodule update --init`、`uv sync --project test`（靶场 Flask 虚拟环境建在 `test/.venv`，不污染系统 Python）。

## 快速开始（5 分钟）

```bash
# 1) 构建并启动 relay（会打印监听地址；--token 省略时自动生成并打印）
cd src/relay && cargo build --release
./target/release/jsrpc-relay --listen 0.0.0.0:8899 --token my-secret

# 2) 构建 Chrome 扩展，产物在 src/extension/dist
cd src/extension && pnpm install && pnpm build
# 打开 chrome://extensions → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择 src/extension/dist

# 3) 在 Chrome 里打开目标网页，例如仓库自带的测试靶场（也可用任意含 AppCrypto.encrypt 的页面）：
uv run --project test python test/server.py --host 127.0.0.1 --port 8787
#    浏览器打开 http://127.0.0.1:8787/login （其余页面与函数目录见 http://127.0.0.1:8787/）
#    点击工具栏上的 chromeJSRPC 图标打开控制台：
#    - 「连接设置」：Relay 地址填 ws://127.0.0.1:8899/ws/agent，Token 填 my-secret，保存并重连
#    - 「函数注册」→ 新增注册：名称 rangeEncrypt，方式「全局函数路径」，路径 AppCrypto.encrypt，URL 匹配 http://127.0.0.1/login*

# 4) 安装并使用 Python SDK
cd src/sdk && uv sync
uv run python - <<'PY'
from chrome_jsrpc import JsrpcClient

with JsrpcClient("http://127.0.0.1:8899", token="my-secret") as client:
    print(client.call("rangeEncrypt", "hello", "k1"))                    # 单条 → enc:Mj82NjUmMWs=
    print(client.batch("rangeEncrypt", [["a", "key"], ["b", "key"]]))     # 批量，一次往返
PY
```

更完整的步骤（含目标页示例代码、原理说明与排错）见 [doc/usage/quickstart.md](doc/usage/quickstart.md)。

## 三端简介

| 端 | 目录 | 技术栈 | 职责 |
| --- | --- | --- | --- |
| Chrome 扩展 | `src/extension/` | TypeScript、Vue 3、Vite 6、PrimeVue 4 | 控制台 UI、注册表、连接 relay、在目标页 MAIN world 执行函数并回传结果 |
| 转发服务 | `src/relay/` | Rust、axum 0.8、tokio | 鉴权、Agent 路由、单条/批量调用转发、超时与错误码映射 |
| Python SDK | `src/sdk/` | Python ≥3.10、httpx | 同步/异步客户端：`call` / `batch` / `agents` / `health` |

## 文档导航

- 使用教程
  - [快速开始（全链路 5 分钟跑通）](doc/usage/quickstart.md)
  - [扩展使用说明（安装、界面、注册模式、试跑、限制）](doc/usage/extension.md)
  - [Relay 部署与接口说明（参数、鉴权、API、TLS 反代、错误码）](doc/usage/relay.md)
  - [Python SDK 使用说明（同步/异步、批量语义、异常处理）](doc/usage/sdk.md)
  - [自动编译打包与发布说明（GitHub Actions、产物下载与解包用法、教程导出）](doc/usage/release.md)
- 开发与维护（AI / 贡献者）
  - [AI 开发维护规范与常见坑](doc/ai-guide/README.md)
  - [架构与协议规范（HTTP / WebSocket / 执行器细节）](doc/ai-guide/architecture.md)
  - [任务交接文档](doc/handover/README.md)
- 法律
  - [法律免责声明](doc/legal/disclaimer.md)
  - [MIT 开源协议](LICENSE)

## 发布与下载

仓库内置 GitHub Actions 流水线（[`.github/workflows/release.yml`](.github/workflows/release.yml)）：

- 推送符合 SemVer 的 `v*` 标签（如 `v0.1.0`，须与三端及靶场四处版本号一致）即自动跑测试、编译打包并创建 GitHub Release；也可在 Actions 页手动 Run workflow 只构建产物（不创建 Release）。
- 每次发布提供 **测试靶场 zip、扩展 zip、relay 四平台二进制（Linux / Windows / macOS arm64 / macOS x86_64）、Python SDK wheel + sdist、使用教程（Markdown / 自包含 HTML / PDF）及 `SHA256SUMS.txt`**。
- 主仓库与靶场均为公开仓库，推标签或手动触发即可直接构建，无需额外凭据；详细发版步骤、解包用法与本地教程导出见 [doc/usage/release.md](doc/usage/release.md)。

## 一键端到端验收

```bash
# 前置：已构建 relay（cargo build --release）与扩展（pnpm build），本机有 Chrome for Testing / Chromium，
#       且已 git submodule update --init 并 uv sync --project test（靶场 Flask 依赖）
node scripts/e2e/run_e2e.mjs
```

脚本会启动真实 relay + 无头 Chrome（加载真实扩展）+ `test/` 测试靶场的 Flask 服务（`/login`、`/checkout`、`/strict`、`/frame`、`/tabs-active`、`/tabs-order`、进阶 `/vault` 闭包 RSA 登录，以及分级关卡 `/`、`/lab/01`…`/lab/15`）+ Python SDK，覆盖界面连接配置、17 条函数注册、path/expression/批量/单项失败/错误映射、与后端交互的登录与签名下单、闭包内 2048 位 RSA 加密与后端解密校验、序列化边界、严格 CSP、iframe 限制、超时、多标签页选择、分级关卡与进度标记及异步客户端，并核对靶场后端记录；产物写入 `tmp/e2e/`（日志、`e2e-report.json`、界面截图）。靶场自身的关卡表、页面、函数与 API 说明见 [`test/README.md`](test/README.md)。

## 已知限制（摘要）

- 仅注入目标页主 frame（不处理 iframe）。
- `expression` 模式依赖目标页允许 `unsafe-eval`；`path` 模式无此限制。
- 页面主线程被同步死循环阻塞时无法真正取消，只能由 relay 超时返回 `TIMEOUT`。
- 参数与返回值走 JSON 序列化；单次请求/批量受体积限制（relay 默认 64MB 请求体上限，建议大任务自行分批）。
- relay 不终结 TLS：公网部署需前置反向代理（HTTPS + WebSocket upgrade），扩展使用 `wss://`。
- 扩展要求 Chrome/Chromium ≥ 116（MV3 + `world: 'MAIN'`）。

## 许可证

本项目采用 [MIT License](LICENSE)。使用本项目即表示你已阅读并同意 [法律免责声明](doc/legal/disclaimer.md)。
