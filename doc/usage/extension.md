# Chrome 扩展使用说明（chromeJSRPC Bridge）

## 安装与打开

- 要求：Chrome / Chromium ≥ 116（Manifest V3、`chrome.scripting.executeScript` 的 `world: 'MAIN'`）。
- 构建：`cd src/extension && pnpm install && pnpm build`，产物在 `src/extension/dist/`。
- 加载：`chrome://extensions` → 打开「开发者模式」→「加载已解压的扩展程序」→ 选择 `dist/`。
- 打开控制台：点击工具栏的扩展图标（若没有显示，在拼图菜单里固定），或在扩展详情页点击「扩展程序选项」。控制台是一个独立标签页 `app.html`，包含三个页签：**函数注册 / 调用记录 / 连接设置**。

### 权限说明

`manifest.json` 中声明的权限，全部服务于「在目标页执行函数」这一件事：

| 权限 | 用途 |
| --- | --- |
| `scripting` | 通过 `chrome.scripting.executeScript` 在目标页 MAIN world 注入执行器 |
| `storage` | 在 `chrome.storage.local` 保存连接配置、注册表、调用记录、连接状态 |
| `tabs` | 按 URL 模式/`tab_id` 找到目标标签页，并在注册弹窗里列出可试跑的标签页 |
| `alarms` | 用 `chrome.alarms` 定期唤醒 Service Worker，维持与 relay 的 WebSocket 连接 |
| `host_permissions: <all_urls>` | 允许向任意 http/https/file 页面注入执行器（具体调用哪个页面由注册项的 URL 匹配模式决定） |

扩展不注册常驻 content script，不拦截网络请求。

## 顶栏

- 左侧：产品标识与控制台标题。
- 右侧：连接状态标签（`已连接 relay` 绿色 / `连接中…` 黄色 / `未连接` 红色；悬停可看最近错误），下方一行显示 Agent 名称、Agent ID 短码、当前 relay 地址。

## 页签一：函数注册

管理「远程可调用的页面函数」列表。

- 工具条：搜索框（按函数名 / 描述 / URL 模式 / 路径 / 表达式过滤）、**新增注册**、刷新按钮。
- 表格列：函数名称、调用方式（`函数路径` / `表达式` 标签）、URL 匹配模式、目标/描述、更新时间、操作（编辑 / 删除，删除有确认弹窗）。
- 注册表变化会立即通过 `hello` 消息同步给 relay；空表时有空态提示。

### 新增 / 编辑弹窗

| 字段 | 说明 |
| --- | --- |
| 函数名称 | SDK 调用时使用的名字，全表唯一。规则：`^[A-Za-z_$][\w$-]{0,63}$`（字母/数字/下划线/`$`/`-`，首字符不能是数字或 `-`，最长 64） |
| 目标页面 URL 匹配模式 | Chrome match pattern 子集，见下文 |
| 调用方式 | 「全局函数路径」（path）或「JS 函数表达式」（expression） |
| 页面函数路径 | 仅 path 模式：点分路径，如 `AppCrypto.encrypt` 或 `window.AppCrypto.encrypt` |
| JS 函数表达式 | 仅 expression 模式：必须求值得到一个函数（普通或 async），如 `async (data, key) => window.AppCrypto.encrypt(data, key)` |
| 描述（可选） | 显示在列表与 relay `/api/v1/agents` 的 `functions[].description` 中 |

**URL 匹配模式（match pattern）支持**：

- `<all_urls>`：匹配 http、https、file、ftp 页面（不匹配 `chrome://` 等内部页）；
- `<scheme>://<host><path>`：`scheme` 可为 `*`（仅 http/https）、`http`、`https`、`file`、`ftp`；
- `host` 可为 `*`、`*.example.com`（含裸域 example.com）、精确主机名；`file://` 可留空 host（`file:///*`）；
- `path` 必须以 `/` 开头，可含 `*` 通配；测试 URL 时忽略端口号（模式里不写端口）；
- 匹配不区分大小写。

**保存校验**：字段缺失/格式错误、重名都会在弹窗内以红色错误列表显示，不会写入。

### 两种调用模式

| | 全局函数路径（path） | JS 函数表达式（expression） |
| --- | --- | --- |
| 原理 | 从 `globalThis` 按 `.` 逐级取值（可省略开头 `window.` / `globalThis.`），拿到函数后以父对象为 `this` 调用 | 页面内 `new Function('return (' + code + ')')()` 得到函数，再以 `this=undefined` 调用 |
| 是否需要 eval | 否 | 是（依赖页面允许 `unsafe-eval`） |
| CSP 兼容性 | 兼容严格 CSP 页面 | 严格 CSP（无 `unsafe-eval`）会报 `INVALID_CODE` |
| 适用场景 | 页面上已有的全局对象方法（最常见、最安全） | 需要组合多步逻辑、访问闭包外表达式、箭头函数/async 写法 |
| 方法 `this` 绑定 | 保留（`obj.fn` 的 `this` 为 `obj`） | 不绑定（`this` 为 `undefined`，需要时请写 `window.Xxx.method(...)`） |

**参数与返回值**：

- 调用参数来自 SDK 的 `args`（单条）或 `items` 中每一项（批量），均通过 JSON 传输，对应页面函数的位置参数。
- 页面函数可以是同步或返回 Promise 的 async 函数，扩展会 `await` 结果。
- 返回值按 JSON 序列化后回传：`undefined`、`function`、`symbol` 变为 `null`；`BigInt` 转为十进制字符串；对象/数组按普通 JSON 规则；**无法序列化的返回值**（如循环引用）只会让该项失败（`PAGE_SERIALIZATION`），不影响同批其它项。
- 批量执行在页面内**按顺序逐项 `await`**，单项抛异常或序列化失败只标记该项失败（`PAGE_ERROR` / `PAGE_SERIALIZATION`），其余项继续；结果顺序与输入 `items` 一一对应。

### 试跑（弹窗底部）

不经过 relay，直接用当前表单内容在目标页面上执行，用于保存前验证注册配置是否正确：

1. 「目标标签页」下拉选择一个已打开的目标页面（可点右侧刷新按钮重新列出 `http(s)`/`file` 标签页）；
2. 「参数」填 JSON 数组，例如 `["hello", "key"]`（对应函数位置参数）；
3. 点击「试跑」，下方黑色结果框显示 JSON 结果（成功）或 `错误码: 信息`（失败，红色框）。

试跑同样会记入调用记录（来源为「试跑」）。试跑使用当前未保存的表单配置，不会写入注册表。

## 在真实页面定位并注册函数（含闭包场景）

远程调用只认「从 `globalThis` 出发能取到的函数」，所以注册前先确认目标函数在哪里：

1. **定位函数**：在目标页 F12 → Sources，给触发加密的按钮处理器 / XHR 调用处下断点，暂停后看 Call Stack 里函数挂在哪个对象上（如 `window.AppCrypto.encrypt`）；也可以在 Console 直接探查 `typeof AppCrypto?.encrypt`。
2. **判断是否全局可达**：`path` 模式会从 `globalThis` 按点分路径逐级取值并 `bind(parent)`，例如 `AppCrypto.encrypt`、`window.AppCrypto.encrypt`；`expression` 模式在页面全局作用域求值，也不能直接引用闭包变量。
3. **闭包 / 组件实例方法**（真实站点常见）：代码形如

   ```js
   // 组件选项里的方法，依赖 this，不在 window 上
   {
     key: "getLoginData",
     value: function () {
       var e = this.rsaPassword(this.passwordNode.value());
       var t = this.state.keepLogin;
       return this.getCommonLoginData({ loginId: this.getLoginId(), password2: e, keepLogin: t });
     }
   }
   ```

   此时在**调试器暂停状态**的 Console 里执行 `typeof this.rsaPassword` 会得到 `'function'`，但 `this` 是当前暂停帧的组件实例，不是 `window`；直接注册 `this.rsaPassword` 或 `rsaPassword` 都会 `FUNCTION_NOT_FOUND`。正确做法是把它挂到全局：

   ```js
   // 暂停在 this.rsaPassword(...) 那一行时，在 Console 执行（任选其一）
   window.__jsrpcTarget = this;                                  // 暴露组件实例
   window.__jsrpcRsaPassword = this.rsaPassword.bind(this);      // 或只暴露绑定好的函数
   // 若页面在 DOM 上有调试句柄（类似 Vue 的 __vue__），也可以：
   // window.__jsrpcTarget = document.querySelector('#vault-app').__component;
   ```

   恢复运行后，按下面的配置注册（以组件方式为例）：

   | 字段 | 值 |
   | --- | --- |
   | 函数名称 | `rsaPassword` |
   | URL 匹配模式 | 目标页面地址的模式，如 `https://login.example.com/*` |
   | 调用方式 | 全局函数路径 |
   | 页面函数路径 | `__jsrpcTarget.rsaPassword`（只暴露函数时填 `__jsrpcRsaPassword`） |

   `path` 模式会把父对象（`__jsrpcTarget`）作为 `this` 传入，方法内部的 `this.xxx` 保持可用，且不走 eval、严格 CSP 页面同样可用。若用表达式模式，等价写法是 `(pwd) => window.__jsrpcTarget.rsaPassword(pwd)`（需页面允许 `unsafe-eval`）。**刷新/跳转页面后挂载的全局引用会丢失**，需要重新挂载。

**URL 匹配模式匹配的是「当前标签页的 URL」，不是页面 JS 请求的接口域名**：

- 扩展按注册项的 URL 模式在 `chrome.tabs.query({})` 的结果里筛选标签页（活动标签页优先，其次 `lastAccessed` 最近），再向该标签页主 frame 注入执行器；页面函数里自己 `fetch('/api/...')` 或请求其它域名与匹配无关。
- 例如页面地址是 `https://app.example.com/login`、页面内加密接口是 `https://api.other.com/encrypt`：URL 模式应写 `https://app.example.com/*` 或 `https://app.example.com/login*`，写成 `https://api.other.com/*` 会因没有匹配标签页而返回 `NO_MATCHING_TAB`（409）。
- 端口不写进模式（匹配时忽略端口）；SPA 改路由后 URL 变化可能不再匹配，写宽一点（`https://app.example.com/*`）更稳；目标标签页需保持打开，且函数位于主 frame（iframe 内函数不支持）。

## 页签二：调用记录

- 最多保留最近 **200** 条记录（超出后丢弃最旧的），存于 `chrome.storage.local` 的 `invokeLog`。
- 工具条：搜索框（函数名 / 错误码 / 错误信息 / 结果预览 / 标签页 URL）、刷新、清空（带确认弹窗）、右侧显示「当前 N 条」。
- 列：时间（悬停看完整日期时间）、来源（`relay` / `试跑`）、函数、方式（函数路径/表达式/unknown）、条数、耗时（ms）、状态（成功/失败）、详情（成功显示结果预览，失败显示 `错误码: 信息`，过长省略，悬停看全文）。
- 批量调用只要有一项失败，整条记录状态即显示「失败」，详情预览中会包含失败项的错误对象；分页默认每页 10 条，可切 10/25/50。

## 页签三：连接设置

- **状态区**：连接状态、最近错误（如有）、连接时间、当前配置的 relay 地址。
- **Relay 地址（WebSocket）**：支持 `ws://`、`wss://`。只填 `主机:端口`（如 `192.168.31.10:8899`）会自动补全 `ws://` 与 `/ws/agent`；填 `http://`/`https://` 会分别转成 `ws://`/`wss://`。
- **Token**：必须与 relay 启动时 `--token`（或环境变量 `JSRPC_TOKEN`，或启动日志中自动生成的 Token）一致，否则 WebSocket 握手会被 relay 以 401 拒绝。输入框可点击眼睛切换显示。
- **Agent 名称**：默认 `default-agent`；多台测试机连同一 relay 时便于区分，SDK 用 `agent=` 可按名称或 Agent ID 路由。
- **Agent ID**：首次使用自动生成的 UUID，只读，可一键复制。
- **保存并重连**：写入配置并立即通知后台重连（无需手动刷新）。保存前会校验 relay 地址与 Token 非空。
- 页面底部提示了 relay 启动命令示例与局域网/公网部署建议（公网请用 `wss://` + TLS 反代）。

## 连接与保活机制

- 后台 Service Worker 使用原生 `WebSocket` 主动连接 relay 的 `/ws/agent`，连接参数通过查询串传递：`token`、`agent_id`、`name`、`version`（浏览器 WebSocket 不能自定义请求头）。
- 连接建立后立即发送 `hello`（携带当前全部注册函数，字段 `name`/`description`/`url_pattern`）；每次注册表变化都会重发 `hello` 刷新。
- 保活：每 20 秒发送一次 JSON `ping`（relay 回 `pong`），并创建 0.5 分钟周期的 `chrome.alarms` 定时唤醒 Service Worker；若连接已断开则触发重连。
- 断线重连：指数退避 `1s × 2^attempt`，上限 30 秒，附加 0~250ms 随机抖动；连上后重置。页面内用 generation 计数避免旧连接的回调干扰新连接。
- 连接状态（`connected` / `connecting` / `disconnected`、最近错误、连接时间）写入 `chrome.storage.local` 的 `status`，控制台顶栏实时反映。
- 配置变更自动重连：仅当 `relayUrl` / `token` / `agentName` 变化时重连，修改其它字段不会打断连接。

## 目标标签页选择规则

一次调用最终落到哪个标签页：

1. SDK/请求显式传了 `tab_id`：直接使用该标签页（不存在 → `TAB_NOT_FOUND`）；
2. 否则遍历所有标签页，用注册项的 URL 匹配模式过滤（无匹配 → `NO_MATCHING_TAB`）；
3. 多个匹配时优先**当前活动标签页**，其次 `lastAccessed` 最近访问的标签页。

如需精确控制目标页，建议在 SDK 里传 `tab_id`（可先通过扩展调用记录或 Chrome 调试手段获取），或者把注册项的 URL 模式写得足够精确。

## 用测试靶场试跑 / 验收

仓库根 `test/` 是自带测试靶场（git 子模块，Flask 后端 + 多页页面，函数与 API 目录见 `test/README.md`），适合手动体验与回归：

> 初学者建议从靶场首页的**关卡地图**开始：4 章 15 关（`/lab/01` … `/lab/15`）由浅入深，每关提供任务简报、知识点、操作步骤、验收标准、提示/参考解法与通关标记，跟着做即可从连接到闭包 RSA 逐步熟悉整个套件。

```bash
git submodule update --init
uv sync --project test
uv run --project test python test/server.py --host 127.0.0.1 --port 8787
```

- 关卡地图 `/` 与关卡页 `/lab/01` … `/lab/15`：分级闯关路线与本地通关进度（localStorage）；
- `/login`：`AppCrypto.encrypt`（path，this 绑定）、`AppCrypto.encodeAsync`（expression，Promise）、`AppCrypto.checkedDiv`（抛错）、`RangeValues.serialize`（序列化边界），以及 `AppAuth.login` / `AppAuth.me`（页面函数通过 `fetch` 与 Flask 后端 `/api/login`、`/api/me` 交互，登录成功会写入会话 Cookie）；
- `/checkout`：`CheckoutCrypto.submitOrder`（页面内签名后 POST `/api/orders`，后端校验并记录订单）；
- `/strict`：响应头严格 CSP（无 `unsafe-eval`）——用「试跑」对比 path（`StrictCrypto.tag` 成功）与 expression（`INVALID_CODE`）；
- `/frame`：顶层 `RangeFrame.where()` 可用，iframe 子页独有的 `RangeFrame.childOnly()` 在顶层报 `FUNCTION_NOT_FOUND`（只注入主 frame）；
- `/vault`（进阶）：`rsaPassword` 等函数藏在组件闭包里、不在 `window` 上，需要按上文「闭包 / 组件实例方法」的方式断点挂 `this`（或 `document.querySelector('#vault-app').__component`）后再注册；2048 位 RSA 加密后由 Flask 私钥解密校验，固定账户 `vault-user` / `Vault#2026`；
- `/tabs-active`、`/tabs-order`：配合 `?slot=...` 多开标签页，验证活动标签页优先、`lastAccessed` 回退与 SDK 的 `tab_id` 覆盖。

全链路自动验收见 `node scripts/e2e/run_e2e.mjs`（以靶场为目标页并核对后端记录）。

## 已知限制

- 仅注入目标页**主 frame**，不支持 iframe 内函数。
- 组件闭包 / 实例方法（如 Vue 的 `this.rsaPassword`）不在全局对象上，需先在 DevTools 断点暂停时挂到 `window`（或经页面 DOM 调试句柄接入）再注册；页面刷新/跳转后挂载失效，需要重新挂载。
- URL 匹配模式匹配的是**当前标签页的 URL**，不是页面函数请求的接口域名；SPA 路由变化可能导致不再匹配。
- `expression` 模式受目标页 CSP 限制（需要 `unsafe-eval`）；优先使用 `path` 模式。
- 页面主线程被同步死循环阻塞时无法真正取消：relay 超时后返回 `TIMEOUT`，但页面脚本仍需等它自己结束（浏览器可能提示页面无响应）。
- 批量在页面内顺序执行，单个超长任务会阻塞同批后续项，请自行控制批大小与耗时。
- 批量/单次参数受 JSON 体积与 relay 请求体上限（默认 64MB）约束。
- Chrome 需保持运行且目标标签页保持打开；浏览器关闭期间调用会得到 `AGENT_DISCONNECTED` / `NO_AGENT`，重新打开后扩展会自动重连。
- 扩展不会自动重试失败调用；重试语义由调用方决定（注意被调函数是否幂等）。

## 高级：查看/重置本地存储

所有状态存于 `chrome.storage.local`，键为：

| key | 内容 |
| --- | --- |
| `config` | `{ relayUrl, token, agentName, agentId }` |
| `registrations` | `Registration[]`（`id/name/mode/path?/code?/urlPattern/description/updatedAt`） |
| `invokeLog` | `InvokeLogEntry[]`（最新在前，最多 200 条） |
| `status` | `{ state, lastError?, connectedAt?, updatedAt }` |

在控制台页面的 DevTools Console 中可直接 `chrome.storage.local.get(null)` 查看；卸载重装扩展会清空这些数据。
