# 自动编译、打包与发布（GitHub Actions）

仓库通过 `.github/workflows/release.yml` 自动完成「测试门禁 → 编译打包 → 导出使用教程 → 发布 GitHub Release」，一次发布产出 **靶场 + 三端各一个包/可执行程序 + 使用教程（Markdown / HTML / PDF）+ SHA256 校验和**。

## 触发方式

| 方式 | 操作 | 行为 |
| --- | --- | --- |
| 推版本标签（正式发布） | 推送符合 SemVer 的 `v*` 标签，如 `v0.1.0` | 全量构建并创建 GitHub Release，附上全部产物与自动生成的 Release Notes |
| 手动触发（仅构建） | GitHub 仓库 → Actions → `release` → Run workflow（选分支） | 跑完全部测试、打包与教程导出，产物只挂在该次运行的 **Artifacts**，**不创建 Release** |

## 一次性前置：配置私有子模块凭据

主仓库 `GitHubNull/chromeJSRPC` 与靶场 `GitHubNull/chromeJSRPC-range` 均为私有仓库。默认 `GITHUB_TOKEN` 无法读取同账号下的其他私有仓库，因此需要在主仓库配置一个 PAT：

1. 在 GitHub 生成 Fine-grained personal access token（或具有 `repo` 读取权限的 Classic PAT）：Repository access 同时勾选 `GitHubNull/chromeJSRPC` 与 `GitHubNull/chromeJSRPC-range`，权限授予 **Contents: Read-only**（细粒度 PAT 建议同时给主仓库 Contents: Read，因为 `actions/checkout` 会用同一个 token 拉取主仓库与子模块）。
2. 打开 `GitHubNull/chromeJSRPC` → **Settings → Secrets and variables → Actions → New repository secret**：
   - Name：`SUBMODULE_TOKEN`
   - Secret：粘贴上一步的 PAT
3. 保存即可。未配置或过期时，`validate` / `build-range` 会在开头给出明确报错并终止。

## 正式发版步骤

### 1. 同步四处版本号

四处版本号必须保持一致，否则 `validate` 会拒绝构建：

| 文件 | 字段 |
| --- | --- |
| `src/relay/Cargo.toml` | `[package]` 的 `version` |
| `src/extension/package.json` | 顶层 `version` |
| `src/sdk/pyproject.toml` | `[project]` 的 `version` |
| `test/pyproject.toml`（子模块） | `[project]` 的 `version` |

> 若修改了 `test/` 子模块，需先在 `test/` 内提交并推送，再在主仓库提交新的 gitlink（见 `AGENTS.md`）。

### 2. 跑本地门禁并提交

按 `AGENTS.md` 跑完 relay / 扩展 / SDK / 全链路 E2E 门禁后，提交并推送到 `main`。

### 3. 打标签并推送

```bash
# 在 main 最新提交上打 annotated tag
git tag -a v0.1.0 -m "chromeJSRPC v0.1.0"
git push origin main
git push origin v0.1.0
```

推送标签后 GitHub Actions 自动执行：

```
validate（SemVer + 四处版本一致性 + 私有子模块检出）
   ├── build-relay（Linux 集成测试 + Linux / Windows / macOS arm64 / macOS x86_64 四平台编译与 --help 冒烟）
   ├── build-extension（vue-tsc + vitest + vite build + zip 结构校验）
   ├── build-sdk（pytest + uv build wheel/sdist）
   ├── build-range（uv sync + Flask /api/health 冒烟 + zip）
   └── build-tutorial（合成 Markdown + 自包含 HTML + Chrome 无头打印 PDF）
        └── release（汇总全部产物 + 生成 SHA256SUMS.txt + gh release create）
```

### 标签命名规则

- 严格 SemVer：`vMAJOR.MINOR.PATCH`（禁止前导零，如 `v01.0.0` 会被拒绝），可带预发布段 `-alpha.1` / `-beta.1` 或构建元数据 `+build.1`（比对版本号时会剥离 `+...`）。
- **标签版本必须与四处版本号一致**：例如仓库版本均为 `0.1.0` 时，推 `v0.2.0` 会直接报错；需要先发版就先把四处版本号改为 `0.2.0`。
- 带 `-` 的标签（如 `v0.2.0-beta.1`，需仓库版本同为 `0.2.0-beta.1`）会自动以 **Pre-release** 发布且不标记为 Latest。
- 只想构建测试包、不想升版本号时，用 Actions 页的 **Run workflow**（`workflow_dispatch`），产物在运行详情页下载。

## 发布产物清单与用法

以 `v0.1.0` 为例，Release 包含以下资产：

| 资产 | 说明 | 使用方式 |
| --- | --- | --- |
| `chrome-jsrpc-range-0.1.0.zip` | 测试靶场（Flask 后端 + 15 关内容 + 模板/静态资源） | 解压到目录后：`uv sync` → `uv run python server.py`（默认 `http://127.0.0.1:8787`） |
| `chrome-jsrpc-extension-0.1.0.zip` | Chrome MV3 扩展（`manifest.json` 位于 zip 根） | 解压到固定目录 → `chrome://extensions` → 开发者模式 →「加载已解压的扩展程序」选择该目录 |
| `jsrpc-relay-0.1.0-x86_64-unknown-linux-gnu.tar.gz` | Linux x86_64 relay 二进制 | `tar -xzf … && ./jsrpc-relay --listen 127.0.0.1:8899 --token my-secret` |
| `jsrpc-relay-0.1.0-x86_64-pc-windows-msvc.zip` | Windows x86_64 relay 可执行程序 | 解压后 `.\jsrpc-relay.exe --listen 127.0.0.1:8899 --token my-secret` |
| `jsrpc-relay-0.1.0-aarch64-apple-darwin.tar.gz` | macOS Apple Silicon (arm64) relay 二进制 | `tar -xzf …` 后运行 `./jsrpc-relay` |
| `jsrpc-relay-0.1.0-x86_64-apple-darwin.tar.gz` | macOS Intel (x86_64) relay 二进制 | `tar -xzf …` 后运行 `./jsrpc-relay` |
| `chrome_jsrpc-0.1.0-py3-none-any.whl` | Python SDK wheel | `pip install chrome_jsrpc-0.1.0-py3-none-any.whl` 或 `uv pip install …` |
| `chrome_jsrpc-0.1.0.tar.gz` | Python SDK 源码分发包（sdist） | `pip install chrome_jsrpc-0.1.0.tar.gz` |
| `chrome-jsrpc-tutorial-0.1.0.md` | 使用教程 Markdown 版 | 文本/编辑器阅读；内部链接已改写为单文件章节锚点 |
| `chrome-jsrpc-tutorial-0.1.0.html` | 使用教程自包含 HTML 版 | 内嵌样式、无外部资源，双击即可离线浏览器阅读（带目录跳转） |
| `chrome-jsrpc-tutorial-0.1.0.pdf` | 使用教程 PDF 版 | A4 排版（含封面、单页目录、正文章节分页与法律免责声明），可直接打印/分享 |
| `SHA256SUMS.txt` | 全部资产的 SHA-256 校验和 | 下载后执行 `sha256sum -c SHA256SUMS.txt` |

### 手动导出使用教程（本地）

教程正文直接合成自 `doc/usage/{quickstart,extension,relay,sdk}.md` 与 `doc/legal/disclaimer.md`（单一事实来源，改使用文档即自动进入教程）：

```bash
npm --prefix scripts/docs ci
node scripts/docs/build_tutorial.mjs --out tmp/tutorial
# 默认读取 src/relay/Cargo.toml 版本号；也可显式指定：
# node scripts/docs/build_tutorial.mjs --version 0.1.0 --out tmp/tutorial

# 需要 PDF 时，用支持无头打印的 Chrome / Chromium：
google-chrome --headless=new --no-pdf-header-footer \
  --print-to-pdf=tmp/tutorial/chrome-jsrpc-tutorial-0.1.0.pdf \
  "file://$PWD/tmp/tutorial/chrome-jsrpc-tutorial-0.1.0.html"
```

## 成本与维护提示

- 私有仓库的 GitHub Actions 按倍率消耗分钟数：Linux 1×、Windows 2×、macOS **10×**。本工作流仅在推 `v*` 标签或手动触发时运行，并启用了 Rust / pnpm / uv / npm 缓存；单次全矩阵发布粗估约 75–100 billed 分钟。
- macOS 构建使用 `macos-26`（arm64）与 `macos-26-intel`（x86_64）原生 runner；GitHub 已退役 `macos-13` / `macos-14`，2027 年 8 月后 GitHub-hosted runner 将全面停止支持 macOS x86_64，届时如仍构建 Intel 包需调整矩阵。
- 修改打包内容、产物命名或新增平台时，改 `.github/workflows/release.yml` 并同步更新本文档。
