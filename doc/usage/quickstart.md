# 快速开始：5 分钟跑通全链路

本教程从零搭建 `Python SDK → Rust relay → Chrome 扩展 → 目标网页 JS 函数` 的完整调用链，并用本地演示目标页验证单条与批量调用。

## 前置条件

| 依赖 | 版本 / 说明 |
| --- | --- |
| Rust 工具链 | 稳定版 `cargo`（构建 `src/relay`） |
| Node.js + pnpm | Node ≥ 18，`pnpm`（构建 `src/extension`） |
| Python + uv | Python ≥ 3.10，`uv`（管理 `src/sdk`） |
| Chrome / Chromium | ≥ 116（MV3 扩展 + `chrome.scripting` MAIN world）；推荐 Chrome for Testing 或 Chromium，品牌版 Chrome ≥137 默认不允许命令行 `--load-extension` 加载未打包扩展（手动「加载已解压的扩展程序」仍可用） |

> 说明：relay 与浏览器可以在同一台机器，也可以在不同机器（把下面的 `127.0.0.1` 换成 relay 主机的局域网 IP 即可）。本例全部在本机完成。

## 第 1 步：构建并启动 relay

```bash
cd src/relay
cargo build --release
./target/release/jsrpc-relay --listen 0.0.0.0:8899 --token my-secret
```

启动日志类似：

```
INFO jsrpc-relay listening on http://0.0.0.0:8899
INFO agent websocket endpoint: ws://0.0.0.0:8899/ws/agent
INFO token authentication enabled
```

- `--token` 省略时会自动生成一个随机 Token 并在日志里打印（`WARN no token configured; generated token ...`），扩展与 SDK 都用它。
- 验证存活：`curl http://127.0.0.1:8899/health` → `{"status":"ok","agents":0,"version":"0.1.0"}`。

更多参数（超时、请求体上限、环境变量、TLS 反代）见 [relay.md](relay.md)。

## 第 2 步：构建并加载 Chrome 扩展

```bash
cd src/extension
pnpm install
pnpm build
```

构建产物在 `src/extension/dist/`（含 `manifest.json`、`app.html`、`background.js`、`icons/`）。

1. 打开 `chrome://extensions`，开启右上角「开发者模式」；
2. 点击「加载已解压的扩展程序」，选择 `src/extension/dist` 目录；
3. 建议在工具栏扩展菜单里把 **chromeJSRPC Bridge** 固定出来。

## 第 3 步：启动测试靶场（或任意目标网页）

仓库根 `test/` 是自带的测试靶场（git 子模块，Flask 后端 + 多页页面，函数/API 目录与预期结果见 `test/README.md`）。初始化子模块并同步依赖后启动：

```bash
git submodule update --init
uv sync --project test        # Flask 依赖只装进 test/.venv；首次拉包需网络
uv run --project test python test/server.py --host 127.0.0.1 --port 8787
```

浏览器打开：

- <http://127.0.0.1:8787/login> —— 登录页，暴露 `AppCrypto`、`AppAuth`、`RangeValues` 等函数；表单会先加密密码再调用后端 `/api/login`（固定账户 `demo` / `range-pass`，可用于演示“与后端交互”的调用）；
- <http://127.0.0.1:8787/> —— 关卡地图：4 章 15 关由浅入深的闯关路线（`/lab/01` … `/lab/15`），每关有任务简报、知识点、步骤、验收标准与提示 / 参考解法；从 L01「注册第一个函数」开始最合适。页面下方「自由沙盒」保留全部场景页（`/checkout`、`/strict`、`/frame`、`/tabs-active`、`/tabs-order`、进阶 `/vault` 闭包 RSA 登录）及函数、后端 API 与注册示例。

真实页面里函数常藏在组件闭包中（不在 `window` 上），需要先在 DevTools 断点暂停时把组件实例挂到 `window` 再注册；URL 匹配模式写的是**当前标签页的 URL**而不是接口域名。这两点详见 [extension.md](extension.md#在真实页面定位并注册函数含闭包场景)。

也可以换成你自己的目标网页：真实场景里这些函数通常是目标站点自己的加密 / 签名 / 编码逻辑（如 `window.AppCrypto.encrypt`），把下面的注册路径与 URL 匹配模式改成对应值即可。

## 第 4 步：在扩展控制台完成连接与注册

点击工具栏上的 chromeJSRPC 图标（或在 `chrome://extensions` → 详情 → 扩展程序选项）打开控制台页面。

### 4.1 连接 relay（「连接设置」页签）

- **Relay 地址**：`ws://127.0.0.1:8899/ws/agent`（也可只填 `127.0.0.1:8899`，保存时会自动补全 `ws://` 与 `/ws/agent`）；
- **Token**：`my-secret`；
- **Agent 名称**：保持默认 `default-agent` 即可；
- 点击「保存并重连」。右上角状态变为 **已连接 relay**，`/health` 里的 `agents` 变为 `1`。

### 4.2 注册函数（「函数注册」页签 →「新增注册」）

注册一个 path 模式函数：

- 函数名称：`rangeEncrypt`
- 目标页面 URL 匹配模式：`http://127.0.0.1/login*`（匹配测试靶场登录页；Chrome match pattern 忽略端口）
- 调用方式：**全局函数路径**
- 页面函数路径：`AppCrypto.encrypt`

再注册一个 expression 模式函数：

- 函数名称：`rangeEncryptAsync`
- URL 匹配模式：`http://127.0.0.1/login*`
- 调用方式：**JS 函数表达式**
- JS 函数表达式：`async (data) => window.AppCrypto.encodeAsync(data)`

如要体验“与后端交互”的调用，再注册一个 path 模式函数：

- 函数名称：`authLogin`
- URL 匹配模式：`http://127.0.0.1/login*`
- 调用方式：**全局函数路径**
- 页面函数路径：`AppAuth.login`（加密密码后 POST `/api/login`，返回 `{status, ...body}`）

保存前可以在弹窗底部「试跑」区域选择目标标签页、填参数 `["hello", "k1"]` 点击「试跑」，确认页面函数可正常执行（试跑不经过 relay，直接在当前配置的页面上执行，也会记录到调用记录）。

## 第 5 步：用 Python SDK 调用

```bash
cd src/sdk
uv sync
uv run python - <<'PY'
from chrome_jsrpc import JsrpcClient, AsyncJsrpcClient

with JsrpcClient("http://127.0.0.1:8899", token="my-secret") as client:
    print(client.health())
    print(client.agents())

    # 单条调用：位置参数即页面函数的实参
    print(client.call("rangeEncrypt", "hello", "k1"))        # → enc:Mj82NjUmMWs=

    # 后端交互：页面函数加密密码并 POST /api/login，返回 {status, ...body}
    print(client.call("authLogin", "demo", "range-pass"))    # → {'status': 200, 'ok': True, 'user': 'demo'}

    # 批量调用：一次 HTTP 往返，页面内逐项顺序执行
    pairs = [(f"item-{i}", "key") for i in range(100)]
    values = client.batch("rangeEncrypt", [[d, k] for d, k in pairs])
    print(len(values), values[0], values[-1])
PY
```

也可以不传 `base_url`/`token`，改用环境变量：

```bash
export JSRPC_URL=http://127.0.0.1:8899
export JSRPC_TOKEN=my-secret
```

此时 `JsrpcClient()` 会自动读取。异步用法见 [sdk.md](sdk.md)。

## 第 6 步：核对结果

回到扩展控制台 →「调用记录」页签，可以看到每次 relay 调用（来源 `relay`）和试跑（来源 `试跑`）的时间、函数、方式、条数、耗时、成功/失败与详情预览（最多保留最近 200 条）。

## 排错速查

| 现象 / 错误码 | 常见原因与处理 |
| --- | --- |
| 扩展状态一直「未连接」，最近错误提示填写地址/Token | 「连接设置」里 Relay 地址或 Token 为空；或 relay 未启动、端口不通（检查 `curl /health`、防火墙） |
| `401 UNAUTHORIZED` | SDK / 扩展里用的 Token 与 relay 启动时的 `--token`（或日志里生成的 Token）不一致 |
| `503 NO_AGENT` | 还没有扩展连到 relay；或扩展断线重连中（默认最多 30s 退避重试，保存设置会立刻重连） |
| `404 FUNCTION_NOT_FOUND` | 注册函数名与 SDK 调用的 `function` 不一致；或修改注册表后稍等 `hello` 刷新（通常即时生效） |
| `409 NO_MATCHING_TAB` | 没有标签页匹配注册的 URL 模式：打开目标网页，或核对 match pattern 写法 |
| `422 INVALID_CODE` | expression 模式编译失败：表达式不是函数、语法错误，或目标页 CSP 不允许 `unsafe-eval` |
| `422 PAGE_ERROR` | 页面函数执行时抛出异常，查看错误 message（批量时仅该项失败，其余不受影响） |
| `504 TIMEOUT` | 页面函数执行超过 `timeout_ms`（默认 30s）；检查是否死循环或太慢，可在调用时显式设置 `timeout_ms` |

## 一键端到端验收（可选）

完成上面构建后，仓库自带一套全链路验收脚本（真实 relay + 真实 Chrome 扩展 + `test/` 靶场 Flask 服务 + Python SDK，无需手动操作；前置：`git submodule update --init` 与 `uv sync --project test`）：

```bash
# 仓库根目录执行；需要本机有能加载未打包扩展的 Chromium / Chrome for Testing
node scripts/e2e/run_e2e.mjs
```

看到 `E2E_OK` 即通过，日志与界面截图保存在 `tmp/e2e/`。
