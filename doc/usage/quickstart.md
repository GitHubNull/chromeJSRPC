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

## 第 3 步：打开一个目标网页

新建任意本地 HTML 文件（例如 `tmp/demo-target.html`），用 Chrome 打开（地址栏 `file:///.../tmp/demo-target.html`，或放到任意本地/内网 HTTP 服务里）：

```html
<!doctype html>
<html>
<head><meta charset="utf-8"><title>Demo Target</title></head>
<body>
  <h1>Demo Target</h1>
  <script>
    window.DemoCrypto = {
      prefix: 'enc:',
      // 同步“加密”：演示 path 模式保留 this 绑定
      encrypt(data, key) {
        var text = String(data) + '|' + String(key);
        var bytes = '';
        for (var i = 0; i < text.length; i += 1) bytes += String.fromCharCode(text.charCodeAt(i) ^ 0x5a);
        return this.prefix + btoa(bytes);
      },
      // 异步“编码”：演示 expression 模式 + Promise
      async encodeAsync(data) {
        await new Promise(function (r) { setTimeout(r, 5); });
        return 'async:' + btoa(unescape(encodeURIComponent(String(data))));
      }
    };
  </script>
</body>
</html>
```

真实场景里，这些函数通常是目标站点自己的加密 / 签名 / 编码逻辑（如 `window.AppCrypto.encrypt`）。

## 第 4 步：在扩展控制台完成连接与注册

点击工具栏上的 chromeJSRPC 图标（或在 `chrome://extensions` → 详情 → 扩展程序选项）打开控制台页面。

### 4.1 连接 relay（「连接设置」页签）

- **Relay 地址**：`ws://127.0.0.1:8899/ws/agent`（也可只填 `127.0.0.1:8899`，保存时会自动补全 `ws://` 与 `/ws/agent`）；
- **Token**：`my-secret`；
- **Agent 名称**：保持默认 `default-agent` 即可；
- 点击「保存并重连」。右上角状态变为 **已连接 relay**，`/health` 里的 `agents` 变为 `1`。

### 4.2 注册函数（「函数注册」页签 →「新增注册」）

注册一个 path 模式函数：

- 函数名称：`demoEncrypt`
- 目标页面 URL 匹配模式：`<all_urls>`（也可精准填 `file:///*` 或 `https://example.com/*`）
- 调用方式：**全局函数路径**
- 页面函数路径：`DemoCrypto.encrypt`

再注册一个 expression 模式函数：

- 函数名称：`demoEncodeAsync`
- URL 匹配模式：`<all_urls>`
- 调用方式：**JS 函数表达式**
- JS 函数表达式：`async (data) => window.DemoCrypto.encodeAsync(data)`

保存前可以在弹窗底部「试跑」区域选择目标标签页、填参数 `["hello"]` 点击「试跑」，确认页面函数可正常执行（试跑不经过 relay，直接在当前配置的页面上执行，也会记录到调用记录）。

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
    print(client.call("demoEncrypt", "hello", "k1"))

    # 批量调用：一次 HTTP 往返，页面内逐项顺序执行
    pairs = [(f"item-{i}", "key") for i in range(100)]
    values = client.batch("demoEncrypt", [[d, k] for d, k in pairs])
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

完成上面构建后，仓库自带一套全链路验收脚本（真实 relay + 真实 Chrome 扩展 + 演示目标页 + Python SDK，无需手动操作）：

```bash
# 仓库根目录执行；需要本机有能加载未打包扩展的 Chromium / Chrome for Testing
node scripts/e2e/run_e2e.mjs
```

看到 `E2E_OK` 即通过，日志与界面截图保存在 `tmp/e2e/`。
