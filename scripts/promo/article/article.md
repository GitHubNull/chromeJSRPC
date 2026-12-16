# 把网页里的加密函数变成 API：chromeJSRPC 完整上手指南

做授权渗透测试或合法的自动化联调时，经常撞上同一堵墙：**业务逻辑不在接口文档里，而在目标网页的 JavaScript 里**。登录密码要经过 `AppCrypto.encrypt`，下单参数要经过 `CheckoutCrypto.submitOrder` 签名，组件闭包里还藏着一个谁也拿不到的 `rsaPassword`。

常规办法是把 JS 逆向出来再复刻：费时、易错、边界情况多，站点一改版全部返工。另一条路是上无头浏览器，但环境、Cookie、闭包、页面状态依然折磨人。

**chromeJSRPC 换了一个思路：不复制算法，直接调用。**

它是一套开源工具（MIT 协议），把「网页里已经存在的 JS 函数」通过一个 HTTP 接口暴露给调用方：

> 调用方（Python SDK） → HTTP `POST /api/v1/call` → Rust 转发服务（jsrpc-relay） → WebSocket → Chrome MV3 扩展 → 目标页面 MAIN world 里的原始函数

![chromeJSRPC 架构图](assets/arch.svg)

## 一、三端各司其职

| 端 | 技术栈 | 职责 |
| --- | --- | --- |
| Chrome 扩展 | TypeScript + Vue 3 + PrimeVue | 控制台 UI、函数注册表、连接 relay、在目标页 MAIN world 执行函数并回传结果 |
| Rust 转发服务 | axum + tokio | 鉴权、Agent 路由、单条/批量调用转发、超时与错误码映射 |
| Python SDK | Python ≥ 3.10 + httpx | 同步/异步客户端：`call` / `batch` / `agents` / `health` |

调用方、relay、浏览器可以不在同一台机器：relay 是唯一对外入口，扩展**主动向外连** relay，不需要在浏览器所在机器开放任何入站端口。

## 二、核心能力

- **两种注册方式**：
  - `path`（全局函数路径，如 `AppCrypto.encrypt`）：按点分路径取值并调用，**不需要 eval**，兼容严格 CSP 页面，并保留 `this` 绑定；
  - `expression`（JS 函数表达式，如 `async (data) => window.AppCrypto.encodeAsync(data)`）：灵活组合逻辑，支持 Promise / async，要求目标页允许 `unsafe-eval`。
- **批量一次往返**：`items: [[arg...], ...]` 在一次 HTTP 请求里按顺序逐项执行，结果一次性返回。
- **失败隔离**：批量中某项抛错只影响该项（`ok: false` + 错误码），其余项照常返回。
- **超时与错误码**：`TIMEOUT`、`PAGE_ERROR`、`FUNCTION_NOT_FOUND`、`INVALID_CODE`、`NO_MATCHING_TAB` 等语义清晰，便于调用方区分处理。
- **复杂页面**：严格 CSP 页面、多标签页定位（`tab_id` 覆盖 / 活动标签优先）、闭包内的 RSA 函数（调试挂载后通过 `path` 调用）、序列化边界都有真实验证。
- **自带 15 关闯关靶场**：Flask 后端 + 4 章 15 关，从「注册第一个函数」一路打到「闭包里的 RSA」。

## 三、5 分钟跑通

前置：Rust 工具链、Node.js + pnpm、Python ≥ 3.10 与 [uv](https://docs.astral.sh/uv/)。

```bash
# 1) 构建并启动 relay（--token 省略时自动生成并打印）
cd src/relay && cargo build --release
./target/release/jsrpc-relay --listen 0.0.0.0:8899 --token my-secret

# 2) 构建 Chrome 扩展，产物在 src/extension/dist
cd src/extension && pnpm install && pnpm build
# chrome://extensions → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择 dist

# 3) 启动自带靶场，浏览器打开 http://127.0.0.1:8787/login
uv sync --project test && uv run --project test python test/server.py --host 127.0.0.1 --port 8787
```

在扩展控制台里填好 relay 地址和 Token，新增一条注册：

- 函数名称：`rangeEncrypt`
- 调用方式：全局函数路径
- 页面函数路径：`AppCrypto.encrypt`
- URL 匹配模式：`http://127.0.0.1/login*`

然后，Python 端只差一行：

```python
from chrome_jsrpc import JsrpcClient

with JsrpcClient("http://127.0.0.1:8899", token="my-secret") as client:
    print(client.call("rangeEncrypt", "hello", "k1"))
    # 'enc:Mj82NjUmMWs='

    outcomes = client.batch("rangeCheckedDiv", [[10], [0], [5]], raise_on_error=False)
    print([(o.ok, o.value if o.ok else o.error.code) for o in outcomes])
    # [(True, 10), (False, 'PAGE_ERROR'), (True, 20)]
```

返回的 `enc:Mj82NjUmMWs=` 与页面函数自己的输出逐字节一致——因为执行它的就是页面里的那个函数本身。

![目标页面：靶场登录页与执行结果](assets/range-login.png)

## 四、一次真实运行

下面三张图来自项目的端到端验收（真实 relay + 真实 Chrome 扩展 + 真实 Flask 靶场 + 真实 Python SDK）：

1. **目标页面**：靶场 `/login` 表单提交调用 `AppAuth.login`，加密后 POST 到后端，返回 `{"status": 200, "ok": true, "user": "demo"}`；
2. **扩展控制台**：在弹窗里注册 `rangeEncrypt`（`path` 模式，`AppCrypto.encrypt`），列表里共 17 条真实注册覆盖各种边界场景；
3. **调用记录**：每一次远程调用的来源、方式、条数、耗时、状态和结果预览都会记录在案——包括那条 `PAGE_ERROR: Error: zero not allowed` 的失败项。

![扩展控制台：新增注册弹窗](assets/ext-dialog.png)

![扩展控制台：函数注册列表](assets/ext-registrations.png)

![扩展控制台：调用记录（成功与失败一目了然）](assets/ext-logs.png)

## 五、4 章 15 关的闯关靶场

仓库自带一个 Flask 靶场（独立公开仓库 `GitHubNull/chromeJSRPC-range`，以 git 子模块挂在 `test/`），首页是关卡地图，从零开始引导你走完整个调用链：

| 章节 | 关卡 |
| --- | --- |
| 第 1 章 入门篇 | L01 注册第一个函数、L02 SDK 单条调用、L03 批量与顺序、L04 失败隔离与异常、L05 序列化边界 |
| 第 2 章 进阶篇 | L06 expression 与 Promise、L07 超时语义、L08 严格 CSP、L09 URL 模式与多标签、L10 iframe 边界 |
| 第 3 章 实战篇 | L11 会话与 Cookie、L12 签名下单、L13 异步客户端 |
| 第 4 章 挑战篇 | L14 断点挂载闭包、L15 RSA 登录与文件批量实战 |

每关都有任务简报、知识点、操作步骤、验收标准与折叠参考解法；进度存在浏览器 `localStorage`，首页可一键重置。

![关卡地图](assets/range-home.png)

![L01：初识 · 注册第一个函数](assets/lab-01.png)

## 六、边界与已知限制（实话实说）

- 扩展**只向目标页主 frame 注入执行器**，iframe 子页里的函数不能直接按顶层路径访问（靶场 L10 专门固化这条边界）；
- `expression` 模式依赖目标页允许 `unsafe-eval`；`path` 模式不受 CSP 影响；
- 页面主线程被同步死循环阻塞时无法真正取消，只能由 relay 超时返回 `TIMEOUT`；
- 参数与返回值走 JSON 序列化，relay 默认 64MB 请求体上限，大任务请自行分批；
- relay 不终结 TLS：公网部署需前置反向代理（HTTPS + WebSocket upgrade），扩展使用 `wss://`；
- 扩展要求 Chrome / Chromium ≥ 116（MV3 + `world: 'MAIN'`）。

## 七、适用场景与合规提示

chromeJSRPC 面向**已授权的安全测试、自有系统联调与合法自动化场景**：渗透测试项目中快速调用目标页的加密/签名/编码函数、对前端逻辑做接口化验证、教学与安全研究中的浏览器执行链路演示。

> **请仅用于你拥有所有权或已获得明确授权的测试目标与合法用途。** 使用前请阅读仓库内的《法律免责声明》。

## 项目与链接

- 主仓库（开源 · MIT）：`https://github.com/GitHubNull/chromeJSRPC`
- 测试靶场：`https://github.com/GitHubNull/chromeJSRPC-range`
- 仓库内附完整使用教程（快速开始 / 扩展 / relay / SDK）、架构规范文档与一键端到端验收脚本（`node scripts/e2e/run_e2e.mjs`）
- 每次推送 `v*` 标签自动编译打包：四平台 relay 二进制、扩展与靶场 zip、Python SDK wheel，以及 Markdown / HTML / PDF 三格式使用教程

如果这个思路对你有帮助，欢迎到 GitHub 点个 Star、提 Issue 或 PR。
