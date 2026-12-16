# Relay 转发服务使用说明（jsrpc-relay）

Rust 编写的中继服务：对调用方提供 HTTP JSON API（Bearer Token 鉴权），对浏览器扩展提供 WebSocket 接入，负责 Agent 路由、调用转发、超时控制与错误码映射。

## 构建与启动

```bash
cd src/relay
cargo build --release          # 产物：target/release/jsrpc-relay
./target/release/jsrpc-relay --listen 0.0.0.0:8899 --token my-secret
```

## 启动参数与环境变量

| 参数 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `--listen <addr>` | `JSRPC_LISTEN` | `0.0.0.0:8899` | HTTP + WebSocket 监听地址。仅本机使用建议 `127.0.0.1:8899`；需要局域网其它机器访问时用 `0.0.0.0:8899` |
| `--token <token>` | `JSRPC_TOKEN` | 无（自动生成） | 共享 Bearer Token（HTTP API）兼扩展握手 Token。**未提供时启动会生成一个随机 Token 并以 WARN 日志打印**，请从日志复制 |
| `--call-timeout-ms <ms>` | `JSRPC_CALL_TIMEOUT_MS` | `30000` | 默认调用超时；请求自身带 `timeout_ms` 时以请求为准 |
| `--max-body-mb <mb>` | `JSRPC_MAX_BODY_MB` | `64` | HTTP 请求体大小上限，超出返回 413（axum `DefaultBodyLimit`） |

- 日志级别由 `RUST_LOG` 控制（默认 `info`，如 `RUST_LOG=debug` 或 `RUST_LOG=jsrpc_relay=debug`）。
- `Ctrl-C`（SIGINT）触发优雅退出。
- 状态全部保存在内存中：relay 重启后已连接扩展会自动重连（退避最长 30s），期间的进行中调用会失败（扩展重连前得到 `NO_AGENT` / `AGENT_DISCONNECTED`）。

## HTTP API

除 `GET /health` 外，所有接口都需要请求头：

```
Authorization: Bearer <token>
```

错误响应统一信封：

```json
{"ok": false, "error": {"code": "FUNCTION_NOT_FOUND", "message": "function 'aesEncrypt' is not registered on agent 'default-agent'"}}
```

### `GET /health`（免鉴权）

```bash
curl http://127.0.0.1:8899/health
```

```json
{"status":"ok","agents":1,"version":"0.1.0"}
```

### `GET /api/v1/agents`

列出当前已连接的扩展 Agent（按 `connected_at_ms` 升序）：

```bash
curl -H "Authorization: Bearer my-secret" http://127.0.0.1:8899/api/v1/agents
```

```json
{
  "agents": [
    {
      "id": "9dc2ff70-...",
      "name": "default-agent",
      "version": "0.1.0",
      "connected_at_ms": 1765883000000,
      "functions": [
        {"name": "aesEncrypt", "description": "AES 加密", "url_pattern": "https://example.com/*"}
      ]
    }
  ]
}
```

`functions` 来自扩展最近一次 `hello` 消息（即扩展的注册表）。

### `POST /api/v1/call`

```bash
# 单条
curl -sS -X POST http://127.0.0.1:8899/api/v1/call \
  -H "Authorization: Bearer my-secret" -H "Content-Type: application/json" \
  -d '{"function":"aesEncrypt","args":["hello","key"]}'

# 批量（一次往返）
curl -sS -X POST http://127.0.0.1:8899/api/v1/call \
  -H "Authorization: Bearer my-secret" -H "Content-Type: application/json" \
  -d '{"function":"aesEncrypt","items":[["a","k"],["b","k"]]}'
```

请求体字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `function` | string（必填） | 注册函数名 |
| `args` | array | **单条**调用的位置参数列表 |
| `items` | array of array | **批量**调用：每项是位置参数列表，按顺序在页面内执行 |
| `agent` | string | 指定处理该调用的 Agent（按 Agent `id` 或 `name` 精确匹配）；不填走自动路由 |
| `tab_id` | number | 指定目标标签页 ID；不填按注册项的 URL 匹配模式自动选页 |
| `timeout_ms` | number | 本次调用超时毫秒数（省略用服务端默认值，最小 1） |

- `args` 与 `items` **二选一**，同时给出 → `400 BAD_REQUEST`；两者都省略按单条 `args: []` 处理。
- 单条成功（200）：

  ```json
  {"ok": true, "result": "<any>", "elapsed_ms": 12}
  ```

- 批量成功（200；注意批量响应整体 `ok` 为 `true` 表示调用被送达并执行完毕，**每项**单独带 `ok`）：

  ```json
  {
    "ok": true,
    "results": [
      {"ok": true, "value": "..."},
      {"ok": false, "error": {"code": "PAGE_ERROR", "message": "Error: boom"}}
    ],
    "elapsed_ms": 25
  }
  ```

- 顶层失败（非 2xx）：`{"ok": false, "error": {"code","message"}}`（见错误码表）。

### Agent 路由规则

1. 请求带 `agent`：在该 Agent 上查找函数；Agent 不存在 → `404 AGENT_NOT_FOUND`；该 Agent 未注册此函数 → `404 FUNCTION_NOT_FOUND`。
2. 未带 `agent`：
   - 当前没有 Agent 连接 → `503 NO_AGENT`；
   - 只有 1 个 Agent 连接 → 用它（该 Agent 未注册此函数 → `404 FUNCTION_NOT_FOUND`）；
   - 多个 Agent → 只在 `hello` 中声明了该函数的 Agent 里找：恰好 1 个 → 用它；0 个 → `404 FUNCTION_NOT_FOUND`；多个 → `409 AMBIGUOUS_AGENT`（错误信息会列出候选 `name(id)`，需显式传 `agent`）。

### 超时模型

- relay 把调用消息下发给扩展后，最多等待 `timeout_ms`（请求值或默认值）；超时返回 `504 TIMEOUT`（`call timed out after {ms} ms`），随后到达的迟到结果会被丢弃。
- 注意：超时只是 relay 不再等待，目标页面里正在同步阻塞的 JS 无法被中断（见扩展已知限制）。

## WebSocket（扩展接入通道）

```
ws://<host>:<port>/ws/agent?token=<token>&agent_id=<uuid>&name=<agentName>&version=<extVersion>
```

- 浏览器 WebSocket 不能带自定义请求头，因此 `token` 走查询串；**Token 不匹配时在升级前直接返回 HTTP 401**，连接被拒绝。
- 每个 Agent 连接有独立连接 ID（relay 内部使用）与独立的出站消息队列，互不阻塞。
- 同一 `agent_id` 重复连接（例如旧连接未及时断开）时，relay 会关闭旧连接、保留新连接。
- Agent 断开时，所有挂在它上面的进行中调用立即以 `503 AGENT_DISCONNECTED` 结束。

消息格式（JSON 文本帧，`type` 字段区分）：

**扩展 → relay**

| type | 字段 | 说明 |
| --- | --- | --- |
| `hello` | `agent_id`, `name`, `version`, `functions: [{name, description, url_pattern}]` | 连接后立即发送；注册表变化后重发以刷新 relay 侧元数据（缺失字段时回退用查询串/默认值） |
| `result` | `id` + 单条 `ok:true, result` / 批量 `ok:true, results` / 失败 `ok:false, error:{code,message}` | 对应某次 `invoke` 的最终结果 |
| `ping` | — | 扩展每 20 秒发送一次，兼做 Service Worker 保活 |

**relay → 扩展**

| type | 字段 | 说明 |
| --- | --- | --- |
| `invoke` | `id`, `function`, `args`（单条）或 `items`（批量，二者只出现其一）, `tab_id`, `timeout_ms` | 一次调用请求 |
| `pong` | — | 对 `ping` 的应答 |

完整消息定义与错误码见 [架构与协议规范](../ai-guide/architecture.md)。

## 错误码表

| code | HTTP 状态 | 产生方 | 含义 |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | relay | JSON 解析失败、缺少 `function`、`args` 与 `items` 同时给出 |
| `UNAUTHORIZED` | 401 | relay | 缺少或错误的 Bearer Token / WS 握手 Token |
| `AGENT_NOT_FOUND` | 404 | relay | `agent` 指定的 Agent 未连接 |
| `FUNCTION_NOT_FOUND` | 404 | relay / 扩展 | Agent 注册表中没有该函数 |
| `TAB_NOT_FOUND` | 404 | 扩展 | 指定 `tab_id` 不存在或标签页无有效 id |
| `AMBIGUOUS_AGENT` | 409 | relay | 多个 Agent 均声明了该函数且未指定 `agent` |
| `NO_MATCHING_TAB` | 409 | 扩展 | 没有标签页匹配注册项的 URL 模式 |
| `PAGE_ERROR` | 422 | 扩展（页面） | 页面函数执行抛错 |
| `PAGE_SERIALIZATION` | 422 | 扩展（页面） | 返回值无法 JSON 序列化（如循环引用） |
| `INVALID_CODE` | 422 | 扩展（页面） | 路径为空/找不到函数，或表达式无法编译（含 CSP 禁止 unsafe-eval）/不是函数 |
| `INVALID_PATTERN` | 422 | 扩展 | 注册项的 URL 匹配模式无效（正常不会出现） |
| `EXECUTE_FAILED` | 422 | 扩展 | 脚本注入失败（如标签页被关闭、页面不可注入） |
| `INTERNAL` | 500 | relay | relay 内部错误 |
| `AGENT_DISCONNECTED` | 503 | relay | 下发时连接已关闭，或等待结果期间 Agent 断开 |
| `NO_AGENT` | 503 | relay | 当前没有任何 Agent 连接 |
| `TIMEOUT` | 504 | relay / 扩展 | relay 等待超过 `timeout_ms`（扩展侧超时时也为 504） |
| （其他） | 413 | axum | 请求体超过 `--max-body-mb` |

## 部署建议

### 局域网 / 单机

- 只允许本机调用：`--listen 127.0.0.1:8899`；允许局域网其它机器调用：`--listen 0.0.0.0:8899`，并确认防火墙放行端口。
- 调用方 SDK 使用 `http://<relay-ip>:8899`；扩展 Relay 地址用 `ws://<relay-ip>:8899/ws/agent`。
- Token 建议使用足够长的随机串（例如 `openssl rand -hex 24`）。

### 公网（TLS 反向代理）

relay **本身不终结 TLS**，公网暴露必须前置支持 WebSocket upgrade 的反向代理并配置证书。nginx 示例：

```nginx
server {
    listen 443 ssl;
    server_name relay.example.com;
    ssl_certificate     /etc/letsencrypt/live/relay.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/relay.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8899;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 3600s;
    }
}
```

此时：

- SDK：`base_url="https://relay.example.com"`；
- 扩展 Relay 地址：`wss://relay.example.com/ws/agent`（保存时只填 `relay.example.com` 会补成 `ws://`，**公网请显式写 `wss://`**）。

额外加固建议：反向代理层限制来源 IP、加访问日志、按需给 HTTP API 单独暴露（`/api/v1/*` 与 `/ws/agent` 可分开鉴权/限流）；Token 定期轮换（同步修改扩展与 SDK）。

### 容量与调优

- 单实例为异步事件循环 + 每 Agent 独立发送队列，适合常规测试/批量加密规模；超大批量请按业务分批（同时受 `--max-body-mb` 限制，默认 64MB）。
- 多个浏览器/多台测试机连同一 relay 时，建议给每个扩展起可区分的 Agent 名称，或调用时用 `agent` 精确路由。

## 测试

```bash
cd src/relay
cargo test          # 15 个集成测试：鉴权、单条/批量、错误映射、路由、超时、断连、心跳、体积上限等
cargo build --release
```
