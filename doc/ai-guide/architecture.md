# 架构与协议规范（architecture）

本文档是 chromeJSRPC 的技术事实来源：三端职责、HTTP/WebSocket 协议、错误码、存储模型、页面执行器细节、时序与修改影响。

## 1. 总览

```
┌──────────────┐   HTTP JSON (Bearer)   ┌──────────────────────┐   WebSocket /ws/agent   ┌──────────────────────────┐
│ Python SDK   │ ─────────────────────▶ │  jsrpc-relay (Rust)  │ ◀──────────────────────▶ │ Chrome MV3 扩展 (SW)     │
│ call / batch │ ◀───────────────────── │  axum + tokio        │   hello / invoke /      │ 控制台 UI (app.html)     │
└──────────────┘                        └──────────────────────┘   result / ping / pong   └───────────┬──────────────┘
                                                                                                      │ chrome.scripting.executeScript
                                                                                                      │ world: 'MAIN', func: pageRunner
                                                                                                      ▼
                                                                                         ┌──────────────────────────┐
                                                                                         │ 目标网页 (MAIN world)     │
                                                                                         │ window.AppCrypto.encrypt  │
                                                                                         └──────────────────────────┘
```

### 一次单条调用的时序

```
SDK                     relay                        扩展 SW                    目标页面
 │ POST /api/v1/call      │                             │                           │
 │ {function,args}        │                             │                           │
 ├───────────────────────▶│ check_auth                  │                           │
 │                        │ resolve_agent → conn/tx     │                           │
 │                        │ add_pending(call_id)        │                           │
 │                        │ WS invoke{id,function,args} │                           │
 │                        ├────────────────────────────▶│ handleRelayInvoke         │
 │                        │                             │ pickTab(urlPattern/tab_id)│
 │                        │                             │ executeScript(MAIN,pageRunner,payload)
 │                        │                             ├──────────────────────────▶│ 找函数 → 调用 → await → JSON.stringify
 │                        │                             │◀──────────────────────────┤ 返回 JSON 字符串 {"results":[...]}
 │                        │                             │ appendLog + 组装 result   │
 │                        │ WS result{id,ok,result}     │                           │
 │                        │◀────────────────────────────┤                           │
 │                        │ take_pending → oneshot.send │                           │
 │ 200 {ok:true,result,   │                             │                           │
 │      elapsed_ms}       │                             │                           │
 │◀───────────────────────┤                             │                           │
```

批量（`items`）流程相同，只是 `invoke.items` 携带 `[[arg...], ...]`，`pageRunner` 在页面内顺序执行全部项后一次性返回 `results` 数组，relay 原样透传。

## 2. HTTP API（relay）

统一约定：

- JSON 请求/响应；鉴权头 `Authorization: Bearer <token>`（`GET /health` 除外）。
- 错误信封：`{"ok": false, "error": {"code": "...", "message": "..."}}`，HTTP 状态码见 §5。
- 请求体上限：`--max-body-mb`（默认 64MB，axum `DefaultBodyLimit`，超出 413）。

### 2.1 `GET /health`

免鉴权。`200 {"status":"ok","agents":<usize>,"version":"<crate version>"}`。

### 2.2 `GET /api/v1/agents`

返回 `{"agents": [AgentView...]}`，按 `connected_at_ms` 升序：

```json
{"id":"uuid","name":"default-agent","version":"0.1.0","connected_at_ms":1765883000000,
 "functions":[{"name":"aesEncrypt","description":"...","url_pattern":"https://example.com/*"}]}
```

数据来自 `AppState.agents: HashMap<conn_id, AgentHandle>` 中每个连接的 `AgentInfo`（由最近一次 `hello` 更新）。

### 2.3 `POST /api/v1/call`

请求体（`CallRequest`）：

```json
{"function":"aesEncrypt","args":["hello","key"],"items":null,"agent":null,"tab_id":null,"timeout_ms":null}
```

| 字段 | 校验/语义 |
| --- | --- |
| `function` | 必填；`trim()` 后不能为空，否则 400 `BAD_REQUEST` |
| `args` / `items` | 二选一；同时为 `Some` → 400 `BAD_REQUEST`；都为 `None` 视为单条 `args=[]`；`items` 为 `Some` 即批量模式 |
| `agent` | 可选；按 Agent `id` 或 `name` 精确匹配 |
| `tab_id` | 可选；透传给扩展作为 `tab_id` |
| `timeout_ms` | 可选；`timeout = req.timeout_ms.unwrap_or(default_timeout_ms).max(1)` |

处理流程（`http.rs::call`）：

1. `check_auth` → 手动 `serde_json::from_slice::<CallRequest>`（错误映射 400，保证统一信封）；
2. 校验 `function`、`args`/`items` 互斥；
3. `state.resolve_agent(req.agent, &function)` → `(conn_id, mpsc::Sender<String>)`；
4. `call_id = Uuid::new_v4()`；`state.add_pending(&call_id, &conn_id)` 得到 `oneshot::Receiver<InvokeOutcome>`；
5. 组装 `RelayMessage::Invoke { id, function, args | items, tab_id, timeout_ms }` 序列化并 `agent_tx.send(...)`（失败 → `take_pending` + 503 `AGENT_DISCONNECTED`）；
6. `tokio::time::timeout(timeout_ms, rx)`：
   - 超时 → `504 TIMEOUT`（`call timed out after {ms} ms`）；
   - `Ok(Err(_))`（发送端被 drop，例如 agent 断连清理）→ `503 AGENT_DISCONNECTED`；
   - `Ok(Ok(InvokeOutcome::Ok { result, results }))`：批量返回 `{"ok":true,"results":[...],"elapsed_ms":N}`，单条返回 `{"ok":true,"result":<any>,"elapsed_ms":N}`；
   - `Ok(Ok(InvokeOutcome::Err(body)))` → `ApiError::from_agent(body)`（按错误码映射状态）。

### 2.4 Agent 路由算法（`state.rs::resolve_agent`）

```
if requested(agent) is Some(req):
    find handle where info.id == req or info.name == req
    not found → 404 AGENT_NOT_FOUND("agent '{req}' is not connected")
    !has_function(info.functions, function) → 404 FUNCTION_NOT_FOUND("function '{f}' is not registered on agent '{name}'")
    return handle
if agents.is_empty(): → 503 NO_AGENT("no agent is connected")
if agents.len() == 1:
    !has_function → 404 FUNCTION_NOT_FOUND
    return that agent
providers = agents where has_function(function)
    len == 1 → use it
    len == 0 → 404 FUNCTION_NOT_FOUND("no connected agent provides function '{f}'")
    len > 1  → 409 AMBIGUOUS_AGENT("multiple agents provide function '{f}': name(id), ...; specify 'agent'")
```

`has_function` 比对 `hello.functions[].name`，与扩展注册表实时同步（注册表变更即重发 `hello`）。

## 3. WebSocket 协议（agent 通道）

### 3.1 握手

```
GET /ws/agent?token=<token>&agent_id=<uuid>&name=<name>&version=<ver>
Upgrade: websocket
```

- `ws_handler`（`agent_ws.rs`）先校验查询串 `token == state.token`，不匹配直接返回 **HTTP 401**（不升级）。
- 升级后分配内部 `conn_id = Uuid::new_v4()`（与 `agent_id` 不同：`conn_id` 标识连接实例，`agent_id` 标识扩展身份）。
- 连接使用 `futures_util::StreamExt::split` 拆分为读写两半；出站经容量 128 的 `mpsc::channel<String>` 发送；`close` oneshot 用于在新连接覆盖同 `agent_id` 时关闭旧连接。

### 3.2 消息定义（serde `tag = "type"`, `rename_all = "snake_case"`）

扩展 → relay（`AgentMessage`）：

```jsonc
// 连接后立即发送；注册表每次变化后重发
{"type":"hello","agent_id":"uuid","name":"default-agent","version":"0.1.0",
 "functions":[{"name":"aesEncrypt","description":"AES 加密","url_pattern":"https://example.com/*"}]}

// 单条成功
{"type":"result","id":"<call_id>","ok":true,"result":<any>}
// 批量成功（每项自带 ok）
{"type":"result","id":"<call_id>","ok":true,"results":[{"ok":true,"value":...},{"ok":false,"error":{"code":"PAGE_ERROR","message":"..."}}]}
// 失败（整次调用级错误，如 FUNCTION_NOT_FOUND / NO_MATCHING_TAB / TIMEOUT / EXECUTE_FAILED）
{"type":"result","id":"<call_id>","ok":false,"error":{"code":"...","message":"..."}}

// 保活，每 20s 一次
{"type":"ping"}
```

relay → 扩展（`RelayMessage`）：

```jsonc
// 单条
{"type":"invoke","id":"<call_id>","function":"aesEncrypt","args":["hello","key"],"tab_id":null,"timeout_ms":30000}
// 批量（args 字段省略）
{"type":"invoke","id":"<call_id>","function":"aesEncrypt","items":[["a","k"],["b","k"]],"tab_id":null,"timeout_ms":30000}
{"type":"pong"}
```

> `args` / `items` 使用 `skip_serializing_if = "Option::is_none"`，二者只出现其一。

### 3.3 连接生命周期（`agent_ws.rs`）

1. 读循环收到 `hello` → `state.upsert_agent(conn_id, tx, AgentInfo{id: agent_id.unwrap_or(conn_id), name: name.unwrap_or(query.name), version, functions, connected_at_ms})`。
   - 若同 `agent_id` 已有连接：先发送旧连接 `close` oneshot 将其关闭（旧连接的读循环退出并只清理自己的 `conn_id`），新连接接管 `connected_at_ms`（更新同一 agent 时保留原 `connected_at_ms`）。
2. `result` → `state.take_pending(&id)`：存在则 `send(InvokeOutcome)`；若 `ok:false` 展开 `error` 为 `Err(ErrorBody)`；缺失 `error` 时兜底 `PAGE_ERROR`；找不到 pending（已超时或重复）则忽略。
3. `ping` → `tx.try_send(pong)`（队列满则丢弃，不阻塞读循环）。
4. 连接结束（对端关闭/写任务结束/close 信号）：
   - 写任务 `select!` 于 `close_rx` 与 `rx.recv()`，收到 `None`（发送端 drop）或 close 即结束；读循环结束后最多等待 1s 再 abort。
   - `state.unregister_agent(conn_id)`：若当前注册表仍指向该 `conn_id` 才移除；并把 `pending` 中所有 `conn_id` 匹配的调用以 `InvokeOutcome::Err(AGENT_DISCONNECTED, "agent disconnected while waiting for result")` 结束（oneshot 发送失败忽略）。

## 4. 扩展内部设计（`src/extension`）

### 4.1 构建与清单

- Vite 多入口：`app.html`（Vue UI）与 `src/background/index.ts`（`background.js`，chunk 命名固定为顶层 `background.js`）；`public/` 原样拷贝（`manifest.json`、`icons/`）。
- `manifest.json`：MV3，`minimum_chrome_version: 116`，`background.service_worker = background.js`（`type: module`），`options_ui.page = app.html`（`open_in_tab: true`），无 popup，`action.onClicked` 在后台打开控制台；权限 `scripting`、`storage`、`tabs`、`alarms`，`host_permissions: <all_urls>`。

### 4.2 存储模型（`chrome.storage.local`）

| key | 类型 | 说明 |
| --- | --- | --- |
| `config` | `RelayConfig` = `{relayUrl, token, agentName, agentId}` | `DEFAULT_CONFIG.relayUrl = "ws://127.0.0.1:8899/ws/agent"`；`getConfig()` 首次发现 `agentId` 为空时生成 UUID 并写回 |
| `registrations` | `Registration[]` | 见 §4.3 |
| `invokeLog` | `InvokeLogEntry[]` | 最新在前，最多 200 条（`appendLog` 串行写） |
| `status` | `ConnectionStatus` = `{state: 'connected'\|'connecting'\|'disconnected', lastError?, connectedAt?, updatedAt}` | 顶栏/设置页实时展示 |

`InvokeLogEntry`：`{id, ts, functionName, source: 'relay'|'test', mode: 'path'|'expression'|'unknown', itemCount, ok, elapsedMs, tabId?, tabUrl?, errorCode?, errorMessage?, preview?}`。批量时 `ok` 表示全部项成功，`preview` 为各项结果的截断 JSON（前 160 字符），失败时取第一项失败的 `errorCode/errorMessage`。

### 4.3 注册模型（`Registration`）

```json
{"id":"uuid","name":"aesEncrypt","mode":"path","path":"AppCrypto.encrypt","code":null,
 "urlPattern":"https://example.com/*","description":"","updatedAt":"ISO-8601"}
```

- `name` 全局唯一；校验正则 `^[A-Za-z_$][\w$-]{0,63}$`。
- `mode === 'path'`：`path` 必填，允许前缀 `window.` / `globalThis.`，其余为 `ident(.ident)*`；`cleanRegistration` 丢弃 `code`。
- `mode === 'expression'`：`code` 必填（非空）；`cleanRegistration` 丢弃 `path`。
- `urlPattern` 必须通过 `validatePattern`（`url-match.ts`）：`<all_urls>` 或 `(<scheme>://<host><path>)`，scheme ∈ `*|http|https|file|ftp`，host 支持 `*`、`*.domain`、精确域名、空（file），path 以 `/` 开头可含 `*`；匹配时忽略端口、大小写不敏感。

### 4.4 后台 Service Worker

**`index.ts` 事件与消息**

- `chrome.runtime.onInstalled` / `onStartup`：`ensureAlarm()`（创建周期 0.5 分钟的 `jsrpc-keepalive` alarm）+ `connection.bootstrap()`。
- `chrome.action.onClicked`：打开/聚焦 `app.html` 标签页（`openApp()`）。
- `chrome.alarms.onAlarm`：`connection.ensureConnected()`（OPEN 则发 ping；否则触发重连）。
- `chrome.runtime.onMessage`：
  - `{type:'ui_reconnect'}` → `connection.reloadConfig()`，`sendResponse({ok:true})`（`return true` 保持通道）；
  - `{type:'ui_test_invoke', input}` → `dispatcher.testInvoke(input)` → `sendResponse(outcome)`（`return true`）。
- `chrome.storage.onChanged`（仅 `local`）：
  - `registrations` 变化 → `connection.refreshHello()`（重发 hello）；
  - `config` 变化且 `relayUrl`/`token`/`agentName` 任一变化 → `connection.reloadConfig()`。
- 脚本末尾 `connection.bootstrap()`。

**`ws-client.ts`：`RelayConnection`**

- 常量：`PING_INTERVAL_MS = 20_000`，`MAX_BACKOFF_MS = 30_000`。
- 状态字段：`ws`、`config`、`generation`、`reconnectTimer`、`pingTimer`、`attempt`、`started`、`connecting`。
- `bootstrap()` → `started=true` + `connect()`；`reloadConfig()` → 读取 config，`closeSocket()` 后 `connect()`；`reconnectNow()` → 清重连定时器 + `connect()`。
- `connect()`：
  - 无 `relayUrl`/`token`/`agentId` → `setStatus(disconnected, lastError='请先在「连接设置」中填写 relay 地址和 Token')` 并返回；
  - `buildAgentUrl(config, version)` 失败 → `disconnected` + 错误信息；
  - `const gen = ++generation`；`setStatus(connecting)`；`new WebSocket(url)`；
  - `onopen`：校验 gen → `attempt = 0`，`setStatus(connected, connectedAt=now)`，`sendHello()`，启动 ping 定时器；
  - `onmessage`：校验 gen → `onMessage()`：`invoke` → `handleRelayInvoke(msg)` → `send(reply)`；`pong` 忽略；
  - `onclose`：校验 gen → 停 ping、`ws=null`、`scheduleReconnect(gen, '与 relay 的连接已断开')`；`onerror` 不单独处理（随后必有 close）。
- `scheduleReconnect(gen, message)`：校验 gen 与未清理状态 → `setStatus(disconnected, message)` → 延迟 `min(30s, 1s * 2^min(attempt,5)) + random(0..250ms)` 后 `connect()`（`attempt++`）。
- `sendHello()`：`loadFunctions()` 读取注册表映射为 `{name, description: reg.description||'', url_pattern: reg.urlPattern||''}` → 发送 `{type:'hello', agent_id, name, version: chrome.runtime.getManifest().version, functions}`。
- `closeSocket()`：`generation++` 并把当前 ws 的所有 handlers 置 null 后 `close()`，再置 `ws=null`。
- `ensureConnected()`：若 `ws.OPEN` 则 `send({type:'ping'})`；`CONNECTING` 直接返回；否则触发重连。
- `refreshHello()`：若已 OPEN 则 `sendHello()`。

**`dispatcher.ts`：调用调度**

- `DEFAULT_TIMEOUT_MS = 30_000`，clamp 到 `[100, 600_000]`。
- `pickTab(urlPattern, tabId)`：`tabId` 非空 → `chrome.tabs.get`（失败 `TAB_NOT_FOUND`）；否则 `matchPatternToRegExp`（无效 `INVALID_PATTERN`）→ `chrome.tabs.query({})` 过滤有 url 且匹配的标签页（空 `NO_MATCHING_TAB`）→ 排序：`active` 优先，其次 `lastAccessed` 降序。
- `execute(reg, opts, startedAt)`：
  1. `isBatch = opts.items !== undefined`；`calls = isBatch ? opts.items : [opts.args ?? []]`；
  2. 选标签页（错误记日志并返回 `{ok:false,error}`）；
  3. 组 `RunnerPayload`（`mode:'path'` 带 `path`；否则 `mode:'expression'` 带 `code`；`calls`）；
  4. `work = invokeInPage(tabId, payload)`；`work.catch(()=>undefined)`；`await withTimeout(work, timeoutMs)`：超时 → `TIMEOUT`（`页面执行超时（{ms} ms）`）；注入异常 → `EXECUTE_FAILED`；
  5. 批量：`{ok:true, results: pageResults}`；单条：取 `pageResults[0]`（缺失时 `EXECUTE_FAILED`），成功 `{ok:true, result: item.value ?? null}`，失败 `{ok:false, error}`；
  6. 每次调用都 `appendLog(...)`（成功/失败均记，含 `preview` 截断到 160 字符）。
- `runInvoke(opts)`：按 `functionName` 查注册表；找不到 → 记日志 + `FUNCTION_NOT_FOUND`（`未找到名为「x」的注册函数`）；否则 `execute`。
- `testInvoke(input)`：把 UI 草稿当临时注册项（`urlPattern` 缺省 `<all_urls>`，`timeoutMs` 缺省 15000，`source:'test'`，`tabId` 必传）→ `execute`。
- `handleRelayInvoke(msg)`：`runInvoke(source:'relay')` → 组装 `ResultReply`：批量返回 `{type:'result', id, ok:true, results}`；单条 `{type:'result', id, ok:true, result: outcome.result ?? null}`；失败 `{type:'result', id, ok:false, error}`。

**`page-runner.ts`：页面执行器（必须自包含）**

```ts
interface RunnerPayload { mode: 'path' | 'expression'; path?: string; code?: string; calls: unknown[][] }
type RunnerItemOutcome = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } }
export async function pageRunner(payload: RunnerPayload): Promise<string>  // 返回 '{"results":[...]}' JSON 文本
```

执行步骤：

1. 解析目标函数：
   - `path`：去掉前缀 `window.`/`globalThis.`，按 `.` 从 `globalThis` 逐级取值（保持 `parent` 引用），非函数 → `setupError FUNCTION_NOT_FOUND`，否则 `fn = current.bind(parent)`；
   - `expression`：空 → `INVALID_CODE`；`new Function('return (' + code + ');')()` 抛错或结果非函数 → `INVALID_CODE`（抛错信息附带 `unsafe-eval` 提示）。
2. 若 `setupError`：为每个 call 生成同一个错误项，直接返回（批量大小与输入一致，便于上层对齐）。
3. 顺序 `for` 循环：
   - `await fn.apply(undefined, callArgs)`（callArgs 非数组时按 `[]`）；`async` 函数自然 await；
   - `serializeValue(value)`：`undefined`/`function`/`symbol` → `'null'`；`JSON.stringify(value, replacer)` 中 `bigint` → 十进制字符串；`stringify` 返回 `undefined` → `'null'`；抛错（循环引用等）→ 该项 `PAGE_SERIALIZATION`；
   - 抛错（含 Promise reject）→ 该项 `PAGE_ERROR`，`messageOf` 拼接 `name: message`。
4. 拼接 `'{"results":[' + results.join(',') + ']}'` 返回字符串（避免 scripting 对复杂对象的序列化限制）。

`invokeInPage(tabId, payload)`：`chrome.scripting.executeScript({target:{tabId}, world:'MAIN', func: pageRunner, args:[payload]})`，取 `injection[0]?.result` 字符串并 `JSON.parse`；非字符串抛错（被调度层映射 `EXECUTE_FAILED`）。

### 4.5 控制台 UI

- `App.vue`：顶栏（品牌 + 连接状态 Tag + agent name/id/relayUrl）+ PrimeVue `Tabs`（`registrations` / `logs` / `settings`）；`chrome.storage.onChanged` 同步 `status`、`config`。
- `RegistrationsTab.vue`：搜索、新增、刷新、表格（名称/方式 Tag/URL 模式/目标·描述/更新时间/编辑·删除）、空态；`RegistrationDialog` 受控弹窗。
- `RegistrationDialog.vue`：表单（`#reg-name`、`#reg-pattern`、`mode` SelectButton、`#reg-path` 或 `#reg-code`、`#reg-desc`）、错误列表、Fieldset「试跑」（`chrome.tabs.query` 列标签页 + 刷新、`#test-args` JSON 数组、试跑按钮 → `chrome.runtime.sendMessage({type:'ui_test_invoke', input})`、结果 `<pre>`）；保存时 `validateRegistration` + 重名检查 + `cleanRegistration` + `setRegistrations`。
- `LogsTab.vue`：搜索、刷新、清空（`ConfirmDialog`）、计数、带分页 DataTable（10/25/50 行）、空态；监听 `invokeLog` 变化。
- `SettingsTab.vue`：状态区（连接状态/最近错误/连接时间/当前配置）；表单（`#set-relay`、`#set-token` Password、`#set-name`、只读 `#set-agent-id` + 复制按钮）；保存：`normalizeRelayUrl` + 非空校验 → `setConfig` → `chrome.runtime.sendMessage({type:'ui_reconnect'})` → toast；底部命令提示块。

## 5. 错误码与 HTTP 状态总表

| code | HTTP | 来源 | 触发条件 |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | relay | 非法 JSON、`function` 空、`args`+`items` 同时给出 |
| `UNAUTHORIZED` | 401 | relay | Bearer 缺失/错误；WS 握手 token 错误（HTTP 401，不升级） |
| `AGENT_NOT_FOUND` | 404 | relay | `agent` 指定找不到 |
| `FUNCTION_NOT_FOUND` | 404 | relay / 扩展 / 页面 | 注册表无此函数；或 path 模式解析结果不是函数 |
| `TAB_NOT_FOUND` | 404 | 扩展 | `tab_id` 不存在；标签页无有效 id |
| `AMBIGUOUS_AGENT` | 409 | relay | 多 Agent 均提供该函数且未指定 `agent` |
| `NO_MATCHING_TAB` | 409 | 扩展 | 无标签页匹配 URL 模式 |
| `PAGE_ERROR` | 422 | 页面 | 被调函数抛错 / Promise reject |
| `PAGE_SERIALIZATION` | 422 | 页面 | 返回值无法 JSON 序列化 |
| `INVALID_CODE` | 422 | 页面 | path 为空；expression 为空/编译失败/非函数 |
| `INVALID_PATTERN` | 422 | 扩展 | URL 匹配模式无效（正常校验不会产生） |
| `EXECUTE_FAILED` | 422 | 扩展 | 注入失败、页面执行器返回非字符串 |
| `TIMEOUT` | 504 | relay / 扩展 | relay 等待超时；扩展侧 `withTimeout` 超时 |
| `AGENT_DISCONNECTED` | 503 | relay | 下发时队列关闭；等待期间连接断开（pending 批量失败） |
| `NO_AGENT` | 503 | relay | 当前无 Agent 连接 |
| `INTERNAL` | 500 | relay | relay 内部错误（如序列化 invoke 失败） |
| （413） | 413 | axum | 请求体超过 `--max-body-mb` |
| `UNAUTHORIZED`（本地） | — | SDK | token 为空时本地抛出 `AuthenticationError` |

`agent_code_status(code)` 映射：`FUNCTION_NOT_FOUND|TAB_NOT_FOUND`→404；`NO_MATCHING_TAB`→409；`TIMEOUT`→504；`AGENT_DISCONNECTED|NO_AGENT`→503；`PAGE_ERROR|PAGE_SERIALIZATION|INVALID_CODE|EXECUTE_FAILED`→422；其它→422。

## 6. relay 内部结构（`src/relay`）

```
main.rs      解析 CLI → resolve_token()（缺省生成 2×uuid.simple）→ AppState::new → TcpListener bind → build_app → axum::serve + ctrl_c 优雅退出；日志里不打印 token（生成时 WARN 打印一次）
config.rs    Cli { listen(JSRPC_LISTEN, 0.0.0.0:8899), token(JSRPC_TOKEN, Option), call_timeout_ms(JSRPC_CALL_TIMEOUT_MS, 30000), max_body_mb(JSRPC_MAX_BODY_MB, 64) }
lib.rs       pub mod config/error/http/protocol/state/agent_ws；build_app(state) → router
protocol.rs  CallRequest / FunctionInfo / AgentDesc / AgentMessage / RelayMessage / InvokeOutcome / AgentQuery / ErrorBody
error.rs     ApiError { status, code, message } + IntoResponse(JSON 信封) + agent_code_status
state.rs     Inner { agents: Mutex<HashMap<conn_id, AgentHandle>>, pending: Mutex<HashMap<call_id, PendingCall>> }
             AgentHandle { info: AgentInfo, tx: mpsc::Sender<String>, close: Option<oneshot::Sender<()>> }
             PendingCall { conn_id, tx: oneshot::Sender<InvokeOutcome> }
             方法：upsert_agent（同 agent_id 旧连接发 close、保留原 connected_at_ms）、unregister_agent（匹配 conn_id 才移除 + 失败所有 pending）、add_pending/take_pending、list_agents（按 connected_at_ms 排序）、resolve_agent
http.rs      router：GET /health、GET /api/v1/agents、POST /api/v1/call（默认层 DefaultBodyLimit::max(max_body_bytes)）；check_auth 比对 Bearer（token 错误 → 401 UNAUTHORIZED）
agent_ws.rs  ws_handler（token 校验 → 401；升级 → handle_socket）
```

并发模型：全部 `tokio` 异步；锁只包裹短临界区（`std::sync::Mutex`，不跨 await 持锁）；每个 WS 连接一条读任务（当前任务）与一条写任务（`tokio::spawn`），通过 `mpsc` 与 `oneshot` 解耦。

## 7. SDK 内部结构（`src/sdk/chrome_jsrpc`）

- `client.py`
  - `_Config(base_url, token, timeout)`：`base_url` 依次取参数 → `JSRPC_URL` → `http://127.0.0.1:8899`（去尾 `/`）；`token` 取参数 → `JSRPC_TOKEN` → `""`；`auth_headers()` 在 token 为空时抛 `AuthenticationError`；`http_timeout(timeout_ms)`：显式 `timeout` 优先，否则 `timeout_ms/1000+15` 或 60s。
  - 纯函数：`_build_call_body`（缺省不发送 `agent/tab_id/timeout_ms`；`args` 恒为列表）、`_normalize_items`（拒绝字符串/标量项，接受生成器）、`_error_envelope`（401/`UNAUTHORIZED`→`AuthenticationError`，否则 `RemoteError(code,message,status_code)`；非 JSON 错误体补 `HTTP_<status>`）、`_check_response`、`_parse_single`、`_parse_batch`（每项映射 `BatchOutcome`，结构不符 → `TransportError`）、`_finish_batch`（`raise_on_error=True` → values 或 `BatchError`；否则 outcomes）、`_parse_agents`、`_parse_health`、`_wrap_transport_error`（`httpx.TimeoutException` → “请求 relay 超时”，其它 `httpx.HTTPError` → “无法连接 relay”）。
  - `JsrpcClient` / `AsyncJsrpcClient`：构造 httpx Client/AsyncClient；`call`、`batch`、`agents`、`health`；同步上下文 `close()` / 异步 `aclose()`。
- `errors.py`：`JsrpcError` ← `TransportError`、`AuthenticationError(code)`、`RemoteError(code, message, status_code)`、`BatchError(outcomes, function)`（message 汇总前 3 个失败项）。
- `models.py`：`BatchOutcome(ok, value, error)`、`AgentInfo`/`AgentFunction`（`from_dict` 容错）、`Health`。

## 8. 全链路 E2E（`scripts/e2e`）

被测目标页是 `test/` git 子模块（`GitHubNull/chromeJSRPC-range`，Flask 后端 + 多页靶场，详见 `test/README.md`）：
- 页面：`/`（关卡地图：4 章 15 关卡片、本地进度与自由沙盒入口；页面 fetch `/api/health` 展示后端状态）、`/lab/01`…`/lab/15`（每关“简报 / 知识点 / 步骤 / 验收标准 / 提示与参考解法 / 通关标记”，未知编号 404）、`/login`（`AppCrypto` 基础函数 + `RangeValues.serialize` + `AppAuth` 登录会话）、`/checkout`（`CheckoutCrypto.submitOrder`）、`/strict`（响应头 CSP 无 `unsafe-eval`，`StrictCrypto.tag`）、`/frame` + iframe `/frame-child`（`RangeFrame.where` / 仅子页 `childOnly`）、`/tabs-active` 与 `/tabs-order`（`RangeTabs.identify()` → `tab:<slot>`）、`/vault`（进阶闭包 RSA：`rsaPassword` / `getLoginData` / `submitLogin` 只在组件闭包内，不挂 `window`；DOM 调试句柄 `#vault-app.__component` 可模拟断点挂载 `window.__jsrpcTarget`；2048 位 RSAES-PKCS1-v1_5 随机填充，512 位十六进制密文）。关卡内容在 `levels_ch1.py`…`levels_ch4.py`（`levels.py` 汇总，代码块用 `<pre data-lang="python|javascript|json|conf|bash|html|text">`），前端进度在 `static/js/progress.js`（localStorage 键 `jsrpc-range-progress-v1`），代码块由 `code-highlight.js` + `lab.js` 增强为语言标签/行号/语法高亮/限高滚动/一键复制（样式 `code.css`）。
- JSON API：`GET /api/health`、`POST /api/login`（按同一 XOR+Base64 算法解码 cipher，校验 `demo/range-pass`，设置 Flask session Cookie，记录尝试）、`POST /api/vault/login`（用测试专用 2048 位 RSA 私钥解密 PKCS#1 v1.5 密文，校验 `vault-user/Vault#2026`，记录到 `vaultLogins`）、`POST /api/logout`、`GET /api/me`、`POST /api/orders`（校验 `sig:` 签名并记录）、`GET /api/orders`、`GET /api/records`（含 `logins`/`vaultLogins`/`orders`）、`POST /api/reset`。
- 确定性算法 `encode(data,key) = base64(XOR 0x5a(encodeURIComponent(data) + "|" + encodeURIComponent(key)))`，固定向量见 `test/README.md` 与 `scripts/e2e/range_expect.py`；RSA 因随机填充不做固定向量断言，改为断言 512 位十六进制/两次不同/后端解密结果。

`run_e2e.mjs` 流程（编排在 `run_e2e.mjs`，辅助在 `lib/`）：
1. 清理并创建 `tmp/e2e/`、`e2e.log`、`relay.log`、`range.log`、`e2e-report.json`；删除旧 `tmp/e2e/chrome-profile`；
2. 检查 `src/extension/dist/{manifest.json,background.js}` 与靶场 `test/server.py`（缺失 → 提示 `git submodule update --init`）；定位 relay 二进制（release 优先）、Chrome（`E2E_CHROME` → ms-playwright 缓存最高版本 → 系统 chromium/google-chrome）；
3. 取随机空闲端口，启动 relay（`--token` 随机、`--call-timeout-ms 20000`）与靶场服务（`uv run --project test python test/server.py --host 127.0.0.1 --port <free>`），分别轮询 `/health` 与 `/api/health`；
4. `lib/browser.mjs`：`chromium.launchPersistentContext(profileDir, {executablePath, headless:true, args:['--disable-extensions-except=<dist>','--load-extension=<dist>', ...]})`，等待 `background.js` Service Worker 并提取扩展 ID；
5. `lib/scenario.mjs`：打开 9 个靶场页（含 `/vault`）并校验前置条件——各命名空间函数存在；`StrictCrypto.evalBlocked === true`；iframe 子 frame（Playwright frame）有 `childOnly` 而顶层 `RangeFrame.childOnly === undefined`；4 个 tabs 页 `RangeTabs.identify()` 返回对应 `tab:<slot>`；`/vault` 先确认 `window` 上无 `VaultCrypto`/`rsaPassword`/`__jsrpcTarget`，再以 `window.__jsrpcTarget = document.querySelector('#vault-app').__component` 模拟断点挂载；
6. `verifyLabs`：HTTP 检查 `/lab/01`…`/lab/15` 均 200、`/lab/16` 为 404；打开关卡地图校验 15 张关卡卡与 4 个章节、初始进度 `已完成 0 / 15`；在 `/lab/01` 点击通关标记后校验按钮文案、代码块生成语言标签/行号/语法高亮 token/复制按钮，刷新首页校验进度 `已完成 1 / 15`、第 1 章 `1 / 5`、卡片 `is-done`，再点击重置回到 0；
7. 打开扩展控制台 `chrome-extension://<id>/app.html`，通过 UI 填 `#set-relay`/`#set-token` 并「保存并重连」→ 等「已连接 relay」；
8. 通过「函数注册」弹窗创建 17 条注册（模式写主机+路径、不写端口）：`/login*` 8 条（rangeEncrypt path、rangeEncryptAsync expression、rangeCheckedDiv、rangeRejectAsync、rangeDelay、rangeSerialize、authLogin、authMe）、`/checkout*` 1 条（checkoutSubmit）、`/strict` 2 条（strictTag path、strictExpr expression `(a, b) => a + b`）、`/frame` 2 条（frameWhere、frameChildOnly）、`/tabs-active*` 与 `/tabs-order*` 各 1 条（tabActive、tabOrder）、`/vault*` 2 条（vaultRsa path `__jsrpcTarget.rsaPassword`、vaultLogin path `__jsrpcTarget.submitLogin`）；轮询 relay `/api/v1/agents` 直到 17 个函数全部出现；
9. `lib/tabs.mjs`：经扩展页 `chrome.tabs.query({})` 取 4 个 tab id；`chrome.tabs.update` 先激活 yellow 再激活 red，轮询确认 red active、blue/green/yellow 非 active 且 yellow `lastAccessed > green.lastAccessed`；
10. `uv run --project src/sdk python scripts/e2e/sdk_check.py --url --token --tab-blue <id>`：断言 health/agents（17 函数）、`authMe`（未登录→登录成功→`authMe` 命中 Cookie→错密码 401）、path/expression 单条、50 项批量、`rangeCheckedDiv` 局部失败与 `BatchError`、`rangeRejectAsync` PAGE_ERROR、`rangeSerialize` 边界（undefined/func/symbol→null、bigint→字符串、mixed、unicode、circular PAGE_SERIALIZATION）、严格 CSP（`strictTag` 成功、`strictExpr` INVALID_CODE）、iframe（`frameWhere=top`、`frameChildOnly` FUNCTION_NOT_FOUND）、标签页（默认 red、`tab_id` blue、不存在的 tab id TAB_NOT_FOUND、tabOrder yellow）、超时（`rangeDelay(1500,"late",timeout_ms=300)` → TIMEOUT 504 后普通调用恢复正常）、`checkoutSubmit` 下单、`vaultRsa`（512 位十六进制、同输入两次不同、批量 2 项）、`vaultLogin`（`{status:200,ok:true,user:"vault-user"}`）、未注册函数 404、异步客户端（单条、10 项批量、`ord-e2e-2` 下单、局部失败）；期望值来自 `range_expect.py`；
11. `run_e2e.mjs` 直接请求靶场 `GET /api/orders` 与 `GET /api/records`，并用 SDK 返回的错误 RSA 密文 POST `/api/vault/login`（期望 401 `BAD_CREDENTIALS`）：断言 `ord-e2e-1`/`ord-e2e-2` 已记录且签名与 SDK 返回值一致、登录尝试含 `demo` 成功与失败各一次、`vaultLogins` 含 `vault-user` 成功与失败各一次（证明页面→Flask 后端链路生效）；
12. 扩展「调用记录」页签断言含 `rangeEncrypt`，截图 `ui-logs.png`、`ui-registrations.png`；
13. 写 `e2e-report.json`（含 preconditions/labs/tabs/sdk/backend 摘要）；`finally` 中关闭浏览器、终止 relay 与靶场服务；失败时把 `relay.log`、`range.log` 末尾打进日志。

## 9. 修改影响矩阵（改 X 要看哪里）

| 改动 | 必须同步/回归 |
| --- | --- |
| HTTP 请求/响应字段 | `relay/src/protocol.rs` + `http.rs`、`sdk/client.py`、relay 测试、sdk 测试、`doc/usage/relay.md`、`sdk.md`、本文件 |
| WS 消息格式 | `extension/src/shared/protocol.ts`、`background/ws-client.ts`、`dispatcher.ts`、`relay/src/protocol.rs`、`agent_ws.rs`、relay 测试、本文件 |
| 错误码 | `relay/src/error.rs`、`extension/src/background/{page-runner,dispatcher}.ts`、`sdk/errors.py|client.py`、三端测试、两份 usage 错误码表、本文件 §5 |
| 注册字段/校验 | `extension/src/shared/{protocol,validation}.ts`、`RegistrationDialog.vue`、`dispatcher.ts`、`ws-client.ts::loadFunctions`、extension 单测、`doc/usage/extension.md` |
| 页面执行器语义 | `extension/src/background/page-runner.ts`、`tests/page-runner.test.ts`、`sdk_check.py`、`doc/usage/extension.md`、本文件 §4.4 |
| 扩展 UI 结构/文案 | 对应 `.vue`、`scripts/e2e/run_e2e.mjs` 选择器、`doc/usage/extension.md` |
| relay CLI/环境变量 | `relay/src/config.rs|main.rs`、`doc/usage/relay.md`、`README.md` |
| SDK 公共 API | `sdk/chrome_jsrpc/*`、sdk 测试、`doc/usage/sdk.md`、`scripts/e2e/sdk_check.py` |
