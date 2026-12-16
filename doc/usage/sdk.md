# Python SDK 使用说明（chrome_jsrpc）

调用方 SDK，封装对 relay HTTP API 的访问：同步 `JsrpcClient` 与异步 `AsyncJsrpcClient` 两套等价接口，依赖仅 `httpx`（Python ≥ 3.10）。

## 安装

```bash
cd src/sdk
uv sync            # 创建 src/sdk/.venv 并安装包与开发依赖
```

在其它工程中使用（任选其一）：

```bash
uv add --editable /path/to/chromeJSRPC/src/sdk   # uv 工程
pip install /path/to/chromeJSRPC/src/sdk         # 已有 pip 环境
```

## 创建客户端

```python
from chrome_jsrpc import JsrpcClient, AsyncJsrpcClient

client = JsrpcClient("http://127.0.0.1:8899", token="my-secret")
```

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `base_url` | 环境变量 `JSRPC_URL`，否则 `http://127.0.0.1:8899` | relay 的 HTTP 地址（末尾 `/` 会被去掉） |
| `token` | 环境变量 `JSRPC_TOKEN`，否则空 | 与 relay `--token` 一致的共享密钥；为空时发起需要鉴权的请求会立刻抛 `AuthenticationError`（`health()` 除外） |
| `timeout` | `None` | HTTP 请求超时（秒）。为 `None` 时：未传 `timeout_ms` 的调用用 60s；传了 `timeout_ms` 时用 `timeout_ms/1000 + 15` 秒（给 relay 自身超时留余量） |
| `transport` | `None` | 仅测试用，传入 `httpx.MockTransport` 等自定义 transport |

两个客户端都支持上下文管理器自动关闭底层连接池：

```python
with JsrpcClient(...) as client:
    ...
client.close()

async with AsyncJsrpcClient(...) as client:
    ...
await client.aclose()
```

> SDK **不会自动重试**任何调用（远端函数是否幂等由调用方判断），请按需自行重试。

## 方法

### `call(function, *args, agent=None, tab_id=None, timeout_ms=None)`

单条调用，返回页面函数的返回值（已 JSON 反序列化的 Python 对象）。

```python
cipher = client.call("aesEncrypt", "hello", "key")     # 页面函数收到 ("hello", "key")
raw = client.call("getConfig")                          # 无参数 -> args: []
raw = client.call("enc", "hi", agent="win-test", timeout_ms=60000)
raw = client.call("enc", "hi", tab_id=123)
```

- 位置参数 `*args` 即页面函数的位置参数，必须可被 JSON 序列化（dict/list/str/int/float/bool/None）。
- `agent=` 在多个 Agent 连到同一 relay 时按 Agent 名称或 Agent ID 指定；`tab_id=` 指定目标标签页；`timeout_ms=` 覆盖 relay 默认超时（毫秒）。
- 失败时抛出 `RemoteError` / `AuthenticationError` / `TransportError`（见下文）。

### `batch(function, items, *, raise_on_error=True, agent=None, tab_id=None, timeout_ms=None)`

批量调用：一次 HTTP 往返，扩展在页面内**按顺序逐项执行**，每项以 `items` 中对应元素作为位置参数。

```python
pairs = [["a", "key"], ["b", "key"], ["c", "key"]]

# 默认 raise_on_error=True：全部成功返回 values 列表；任一项失败抛 BatchError
values = client.batch("aesEncrypt", pairs)           # -> ["...", "...", "..."]

# raise_on_error=False：始终返回 list[BatchOutcome]，可逐项检查
outcomes = client.batch("aesEncrypt", pairs, raise_on_error=False)
for i, o in enumerate(outcomes):
    if o.ok:
        print(i, o.value)
    else:
        print(i, o.error.code, o.error.message)
```

- `items`：可迭代对象，每项是参数序列（list/tuple）。**单项为字符串或标量**会直接抛 `ValueError`（避免把 `"abc"` 误拆成三个参数）；也接受生成器。
- `raise_on_error=True`（默认）：返回 `list[Any]`（对应每项的 `value`）；只要有一项 `ok=False`，抛 `BatchError`，其 `.outcomes` 为完整的 `list[BatchOutcome]`、`.function` 为函数名，异常 message 汇总前几项失败信息。
- `raise_on_error=False`：返回 `list[BatchOutcome]`；每项：
  - `ok: bool`
  - `value: Any`（成功时的返回值；失败时为 `None`）
  - `error: RemoteError | None`（失败时为带 `code` / `message` / `status_code=None` 的 `RemoteError`）
- 顶层失败（如 `FUNCTION_NOT_FOUND`、`NO_AGENT`、`TIMEOUT`、鉴权失败、网络错误）与 `raise_on_error` 无关，始终直接抛出对应异常。
- 批量适合「同一函数、多组参数」的加密/编码任务；一批的总体耗时受同一个 `timeout_ms` 约束，超大任务建议在调用方拆成多批。

### `agents() -> list[AgentInfo]`

列出已连接 relay 的扩展 Agent：

```python
for agent in client.agents():
    print(agent.id, agent.name, agent.version, agent.connected_at_ms)
    for fn in agent.functions:
        print("  -", fn.name, fn.description, fn.url_pattern)
```

- `AgentInfo(id, name, version, connected_at_ms, functions: list[AgentFunction])`
- `AgentFunction(name, description, url_pattern)`

### `health() -> Health`

查询 relay 存活（免鉴权）：

```python
h = client.health()      # Health(status="ok", agents=1, version="0.1.0")
```

## 常见任务示例

### 调用真实页面的加密函数（含闭包函数）

目标页面里的加密函数（例如登录页组件闭包中的 `rsaPassword`）通常需要先在页面里挂到全局（见 [extension.md](extension.md#在真实页面定位并注册函数含闭包场景)），再在扩展控制台注册为 path 函数，之后 SDK 调用就是普通的单条/批量：

```python
cipher = client.call("rsaPassword", "MyPassword123")     # 页面 rsaPassword(明文) 的返回值
print(cipher)                                            # 如 512 位十六进制密文
```

### 批量：一次往返处理多条输入

```python
values = client.batch("rsaPassword", [["pass-1"], ["pass-2"], ["pass-3"]])
for item, value in zip(["pass-1", "pass-2", "pass-3"], values):
    print(item, "=>", value)
```

### 多行文本文件：一行一条输入，分批批量并输出结果文件

文件每行一个输入值（如待加密的明文密码），按 `chunk_size` 分批调用并保持结果顺序；空行跳过，失败项写成 `ERROR <code>: <message>` 以保持行号对齐：

```python
import json
from pathlib import Path
from chrome_jsrpc import JsrpcClient, RemoteError

def run_file(input_path: str, out_path: str | None = None,
             function: str = "rsaPassword", chunk_size: int = 50) -> int:
    lines = [line for line in Path(input_path).read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    out = Path(out_path or (input_path + ".out"))
    outputs, failed = [], 0
    with JsrpcClient("http://127.0.0.1:8899", token="my-secret") as client:
        try:
            for start in range(0, len(lines), chunk_size):
                chunk = lines[start:start + chunk_size]
                outcomes = client.batch(function, [[v] for v in chunk], raise_on_error=False)
                for outcome in outcomes:
                    if outcome.ok:
                        value = outcome.value
                        outputs.append(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False))
                    else:
                        failed += 1
                        outputs.append(f"ERROR {outcome.error.code}: {outcome.error.message}")
        except RemoteError as exc:                    # 整批级错误：NO_MATCHING_TAB / FUNCTION_NOT_FOUND / TIMEOUT ...
            print(f"中止: {exc.code} (HTTP {exc.status_code}): {exc.message}")
            return 1
    out.write_text("\n".join(outputs) + "\n", encoding="utf-8")
    print(f"完成: 成功 {len(outputs) - failed}, 失败 {failed}, 输出 {out}")
    return 1 if failed else 0

run_file("tmp/inputs.txt")                            # 输出 tmp/inputs.txt.out（每行一个结果）
```

- 空行与行尾换行符会被去掉，其余字符原样保留（需要去掉每行首尾空白时自行 `.strip()`）。
- 建议按 `chunk_size` 分批而不是一次提交整个文件：一批共享一个 `timeout_ms`，某个页面函数耗时较长时拆小批更稳。
- 单项失败不影响同批其它项（`raise_on_error=False`）；整批级失败（未匹配标签页、函数不在页面、超时等）抛 `RemoteError`，按错误码排查（如页面刷新后闭包挂载丢失会得到 `FUNCTION_NOT_FOUND`）。

## 异步客户端

`AsyncJsrpcClient` 的构造参数与方法签名与同步版完全一致，方法均为协程：

```python
import asyncio
from chrome_jsrpc import AsyncJsrpcClient, BatchError


async def main() -> None:
    async with AsyncJsrpcClient("http://127.0.0.1:8899", token="my-secret") as client:
        print(await client.health())
        one = await client.call("aesEncrypt", "hello", "key")
        values = await client.batch("aesEncrypt", [["a", "k"], ["b", "k"]])
        outcomes = await client.batch("enc2", [[1], [2]], raise_on_error=False)

        # 需要多批并发时可用 asyncio.gather（每批仍是一次往返）
        batches = [[["a", "k"], ["b", "k"]], [["c", "k"], ["d", "k"]]]
        results = await asyncio.gather(*(client.batch("aesEncrypt", b) for b in batches))


asyncio.run(main())
```

## 异常体系

```
JsrpcError
├── TransportError        # 连不上 relay、请求超时、响应不是合法 JSON / 结构不符
├── AuthenticationError   # 缺 token（本地检查）或 relay 返回 401 UNAUTHORIZED；.code
├── RemoteError           # relay 或页面返回的业务错误；.code / .message / .status_code
└── BatchError            # batch(raise_on_error=True) 有单项失败；.outcomes / .function
```

使用示例：

```python
from chrome_jsrpc import (
    JsrpcClient, JsrpcError, TransportError, AuthenticationError, RemoteError, BatchError,
)

try:
    with JsrpcClient() as client:                 # 读取 JSRPC_URL / JSRPC_TOKEN
        print(client.call("aesEncrypt", "hello", "key"))
except AuthenticationError as exc:
    print("Token 不对或未配置:", exc)
except RemoteError as exc:
    print(f"远端错误 {exc.code} (HTTP {exc.status_code}): {exc.message}")
    if exc.code == "NO_MATCHING_TAB":
        ...  # 目标页没打开 / URL 模式不匹配
except TransportError as exc:
    print("网络/响应异常:", exc)
except BatchError as exc:
    for i, outcome in enumerate(exc.outcomes):
        if not outcome.ok:
            print(i, outcome.error.code, outcome.error.message)
except JsrpcError as exc:
    print("其它 SDK 错误:", exc)
```

常见 `RemoteError.code`（含义与 HTTP 状态见 [relay.md](relay.md#错误码表)）：
`BAD_REQUEST`、`UNAUTHORIZED`（→ 通常已是 `AuthenticationError`）、`AGENT_NOT_FOUND`、`FUNCTION_NOT_FOUND`、`TAB_NOT_FOUND`、`AMBIGUOUS_AGENT`、`NO_MATCHING_TAB`、`PAGE_ERROR`、`PAGE_SERIALIZATION`、`INVALID_CODE`、`EXECUTE_FAILED`、`NO_AGENT`、`AGENT_DISCONNECTED`、`TIMEOUT`。

## 序列化与限制提示

- 参数与返回值都是 JSON：不要传 `bytes`、`datetime` 等非 JSON 类型（需要时自行转成 str/base64）；NaN/Infinity 在标准 JSON 中不可移植，避免使用。
- 页面侧 `BigInt` 返回会变成字符串；页面侧 `undefined`/函数/symbol 返回会变成 `None`；循环引用返回值只让该项失败（`PAGE_SERIALIZATION`）。
- 默认 relay 请求体上限 64MB，单次批量过大请拆分。
- 默认调用超时 30s（relay 默认值，或请求的 `timeout_ms`）；批量整体共用一个超时。
- 页面函数执行报错在批量中表现为该项 `ok=False, error.code="PAGE_ERROR"`，不影响其它项；单条调用则直接抛 `RemoteError`。

## 测试

```bash
cd src/sdk
uv run pytest        # 25 个单测：请求体形态、单条/批量解析、异常映射、raise_on_error 两种模式、env 配置、异步客户端
```
