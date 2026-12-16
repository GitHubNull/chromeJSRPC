# AGENTS.md —— AI 代理协作入口

本文件写给接手本仓库的 AI 代理。**动手前请先读**：

1. [doc/ai-guide/README.md](doc/ai-guide/README.md) —— 目录规范、代码入口地图、构建/测试门禁、修改指引、常见坑；
2. [doc/ai-guide/architecture.md](doc/ai-guide/architecture.md) —— 完整协议规范（HTTP API、WebSocket 消息、错误码、注册模型、页面执行器、时序）；
3. [doc/handover/README.md](doc/handover/README.md) —— 当前现状、已验证清单、重验步骤、已知限制与后续建议。

## 目录规范（必须遵守）

- **所有源码在 `src/` 下**，按端语义化为三个目录：`src/extension/`（Chrome MV3 扩展）、`src/relay/`（Rust 转发服务）、`src/sdk/`（Python SDK）。不要把源码放到仓库根或其它位置。
- **临时文件、日志、浏览器 profile、scratch 一律放 `tmp/`**（已 gitignore，仅保留 `.gitkeep`）。
- **文档放 `doc/` 下并按语义分子目录**：`doc/usage/`（使用教程）、`doc/ai-guide/`（AI 开发维护规范与架构）、`doc/handover/`（交接）、`doc/legal/`（法律声明）、`doc/assets/`（README 宣传横幅与扩展控制台界面截图等静态图片）；根目录只保留 `README.md`、`AGENTS.md`、`LICENSE`、`.gitignore`（以及 git 子模块挂载点 `test/`）。
- **脚本放 `scripts/`**（`scripts/e2e/`、`scripts/icons/`、`scripts/docs/` 使用教程 md/html 导出、`scripts/promo/` 宣传物料纯代码流水线）。
- **`test/` 是测试靶场的 git 子模块**（独立公开仓库 `GitHubNull/chromeJSRPC-range`，Flask 后端 + 4 章 15 关分级闯关 + 自由沙盒，见子模块内 `README.md`）。不要把主仓库源码/文档放进去，也不要删除该目录；克隆主仓库后先 `git submodule update --init`。修改靶场须在 `test/` 子仓库内单独提交并推送，再在主仓库提交新的 gitlink（普通构建使用固定提交，不跟随远端最新）。
- 仓库已初始化 Git 并托管于 GitHub（`GitHubNull/chromeJSRPC`，公开，默认分支 `main`）；不要重复 `git init`；不改动无关的既有文件。

## 验证门禁（改完必须跑）

| 端 | 命令（在对应目录执行） | 通过标准 |
| --- | --- | --- |
| relay (`src/relay`) | `cargo test` 与 `cargo build --release` | 15 个集成测试全绿，生成 `target/release/jsrpc-relay` |
| extension (`src/extension`) | `pnpm typecheck` → `pnpm test` → `pnpm build` | vue-tsc 无错、41 个 vitest 用例全绿、`dist/` 含 `manifest.json` / `app.html` / `background.js` / `icons/` |
| SDK (`src/sdk`) | `uv sync` → `uv run pytest` | 25 个用例全绿（虚拟环境只建在 `src/sdk/.venv`，不要往系统 Python 装包） |
| 全链路 E2E（仓库根） | `node scripts/e2e/run_e2e.mjs` | 输出 `E2E_OK`，`tmp/e2e/e2e-report.json` 中 `"ok": true`（以 `test/` 靶场为被测目标页与 Flask 后端） |

补充说明：

- 某些网络环境需要代理才能拉取 Rust crates：在命令前加 `https_proxy=http://127.0.0.1:7890`（按本机实际代理为准），不改仓库配置。
- E2E 需要能加载未打包扩展的 Chromium / Chrome for Testing（脚本优先发现 `~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome`，也可用 `E2E_CHROME` 指定）。品牌版 Google Chrome ≥137 已移除 `--load-extension` 支持，不要指望它。
- E2E 需要 `test/` 子模块已初始化（`git submodule update --init`）且靶场 Flask 依赖已同步（`uv sync --project test`；虚拟环境只建在 `test/.venv`，首次拉包需要时同样加代理环境变量）。
- 改协议（`src/extension/src/shared/protocol.ts`、`src/relay/src/protocol.rs`、SDK `models.py/client.py`）时三端与 `doc/ai-guide/architecture.md`、`doc/usage/*` 必须同步，并补测试。

## 硬性约束

- **单文件 ≤ 500 行（硬上限）**：超限就拆分模块，不豁免。
- **对话与产品 UI、文档默认中文**；代码标识符用英文。
- **不写"简化版"**：按规格完整实现，不要用占位/TODO/降级方案糊弄。
- 代码注释默认不写；只在"为什么"不显然时写一行（如框架怪癖、隐藏约束）。
- 不得向用户真实桌面注入合成键鼠；浏览器验收优先无头独立 profile（E2E 已如此做）。
- 不提交 `tmp/`、`node_modules/`、`dist/`、`target/`、`.venv/` 等产物；不把密钥/Token 写进仓库。

## 常见修改入口

- 新增/修改页面执行逻辑：`src/extension/src/background/page-runner.ts`（必须自包含，不能引用外部模块）；调度/选标签页/超时/日志：`src/extension/src/background/dispatcher.ts`。
- 连接/重连/心跳/hello：`src/extension/src/background/ws-client.ts`；后台监听器：`src/extension/src/background/index.ts`。
- 扩展 UI：`src/extension/src/App.vue` + `src/ui/components/*.vue`；样式：`src/ui/styles.css`。
- relay 路由与状态：`src/relay/src/state.rs`；HTTP 接口：`src/relay/src/http.rs`；WS：`src/relay/src/agent_ws.rs`；错误码：`src/relay/src/error.rs`。
- SDK 客户端：`src/sdk/chrome_jsrpc/client.py`；异常：`errors.py`；模型：`models.py`。
- 测试靶场（Flask 页面/接口/页面函数/分级关卡，`test/` 子模块）：`server.py`、`levels*.py`（15 关内容）、`templates/`、`static/js/`；新增/修改靶场函数、接口或关卡时同步 `test/README.md`、`scripts/e2e/lib/scenario.mjs`、`scripts/e2e/sdk_check.py`、`scripts/e2e/range_expect.py`。
- GitHub 自动编译打包发布流水线：`.github/workflows/release.yml`（推 `v*` SemVer 标签自动发布；`workflow_dispatch` 仅构建 artifacts）；使用教程导出：`scripts/docs/build_tutorial.mjs`（md + 自包含 HTML，CI 用 Chrome 无头打印 PDF）；详见 `doc/usage/release.md`。发版前须同步 `src/relay/Cargo.toml`、`src/extension/package.json`、`src/sdk/pyproject.toml`、`test/pyproject.toml` 四处版本号并与标签一致；两仓均为公开仓库，无需额外凭据（若靶场改回私有则需配置 secret `SUBMODULE_TOKEN`）。
- 宣传物料（B站 / 抖音，纯代码生成）：`scripts/promo/`（`run_all.mjs` 总编排：真栈截图采集 → libtv TTS 旁白与代码合成 BGM → 逐帧渲染 16:9/9:16 视频与封面 → 文章 HTML/Markdown → 抖音 3:4 图文卡片；旁白文案单一来源 `audio/script.mjs`）；产物全部写 `tmp/promo/`，详见 `scripts/promo/README.md`。对外文案须与真实能力一致（如 iframe 子页不直接支持、expression 依赖 `unsafe-eval`）。

## 收尾要求

完成一轮任务后：跑完对应门禁 → 更新 `doc/handover/README.md`（现状/已验证/待办）与受影响的 usage/ai-guide 文档 → 在回复里如实报告已做/未做范围与验证结果。
