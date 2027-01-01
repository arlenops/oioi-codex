# 开发、测试与发版指南

- **适用版本**：`v0.4.64`（分支 `main`，核对日期 `2026-12-30`）
- **面向对象**：项目组长、研发工程师、发版负责人与 AI 助手

---

## 一、环境准备与本地开发

### 1. 基础环境要求
- **Node.js**（CI 使用 `20`）与 **pnpm**（仓库锁定 `pnpm@10.12.3`）
- **Rust**（`rust-version = "1.85.0"`）及对应平台的 Tauri v2 系统依赖（macOS Xcode CLT / Windows MSVC + WebView2 / Linux WebKitGTK）

### 2. 常用开发与构建命令

```bash
cd /Users/arlen/code/moyan_codex
pnpm install

# 官方版 OiOi-Codex 桌面端开发
pnpm dev          # 等价于 pnpm tauri dev

# 代理推广版 OiOi-GPT 桌面端开发
pnpm dev:agent    # 使用 src-tauri/tauri.agent.conf.json + --features agent-edition

# 仅前端开发 / 类型检查 / 渲染端构建
pnpm dev:renderer
pnpm typecheck
pnpm build:renderer         # 官方版渲染包
pnpm build:renderer:agent   # 代理版渲染包（经 scripts/run-edition-renderer.mjs 注入 VITE_APP_EDITION=agent）

# 桌面端安装包构建
pnpm build                  # 官方版
pnpm build:agent            # 代理版
```

> **联调环境切换**：开发态（`import.meta.env.DEV`）下，`OIOI_ORIGIN_PRESETS`（[oioiAccount.ts](../src/lib/api/oioiAccount.ts#L714-L719)）同时提供正式站 `https://oioiart.com` 与测试站 `https://www.oioiai.net`；生产构建仅保留正式站 `https://oioiart.com`。

---

## 二、代码与质量硬规范

1. **Tauri 命令契约**：新增、删除或改名任何 `#[tauri::command]` 后，必须同步更新 [lib.rs](../src-tauri/src/lib.rs) 注册表，并通过 [registeredCommands.test.ts](../tests/lib/registeredCommands.test.ts)。
2. **Rust 规范**：
   - 改动 `src-tauri/` 后必须通过 `cargo fmt --check` 与 `cargo clippy --lib -- -D warnings`；
   - 特别留意 `#[cfg(target_os = "windows")]` 与非 Windows 分支的函数签名与 `mut` 一致性，避免仅在 Windows CI 触发 `-D warnings` 报错；
   - 外部命令与文件探测遵循既有 `tool_discovery` / `CommandDeadline` / `spawn_blocking` 模式，勿阻塞 Tokio 主线程。
3. **前端规范**：
   - 改动前端后必须通过 `pnpm typecheck`、`pnpm build:renderer` 与 `pnpm build:renderer:agent`；
   - **严禁执行全仓 `pnpm format`**（仓库包含上游既有未格式化文件），仅对本次修改或新增的文件执行 `npx prettier --write <files>`。
4. **多语言 README 一致性**：[readmeParity.test.ts](../tests/config/readmeParity.test.ts) 强校验根目录 `README.md` 与 7 份多语言 README 的标题层级、语言切换条和链接完全同步。若非必要勿改动 `README*.md`；若确实改动，须 8 份同步更新并通过该测试。
5. **What's New 校验注意**：尽管 [src/whats-new/README.md](../src/whats-new/README.md) 文字提到多语言，实际代码与校验测试（[whatsNew.ts](../src/lib/whatsNew.ts#L11) 与 [whatsNewEntries.test.ts](../tests/config/whatsNewEntries.test.ts#L9-L13)）强制检查 `zh`（≤ 40 字符）与 `en`（≤ 100 字符），每版最多 4 条。
6. **关于 `knip`**：仓库内 `knip` 存在既有上游未用文件/导出提示；`src-tauri/builtin-skills/**` 已加入 [knip.json](../knip.json) 忽略列表。排查时只关注是否由本次改动引入新增警告。

---

## 三、测试体系与提交前校验

### 1. 测试目录分布
- **Vitest 前端测试（`tests/`）**：
  - `tests/components/`（含 `models/`、`sessions/`、`shell/`）：OiOi 核心弹窗/面板与 CC Switch 复用组件测试（如 `OiOiAccountPanel.test.tsx`、`OiOiAccountPanel.agent.test.tsx`、`OiOiGroupBuyFlow.test.tsx`、`OiOiTopUpDialog.test.tsx`、`OiOiModelConfigDialog.test.tsx`、`ApiAccessPage.test.tsx`、`modelVisualMeta.test.ts`）；
  - `tests/config/`：配置与发版契约（`whatsNewEntries.test.ts`、`readmeParity.test.ts`、`localeCoverage.test.ts`、`localeParity.test.ts`、`macosTitlebarConfig.test.ts`）；
  - `tests/lib/`：命令注册与核心工具契约（`registeredCommands.test.ts` 等）；
  - `tests/utils/`、`tests/hooks/`、`tests/scripts/`（含 `chatgptImageSkill.test.ts`）、`tests/integration/`。
- **Rust 单元测试（`src-tauri/src/`）**：覆盖 `oioi_account`、`edition`、`codex_desktop_zh`、`mcp_image_server`、`commands::misc`、`codex_config`、`database` 等模块。

### 2. 提交前推荐校验命令

```bash
cd /Users/arlen/code/moyan_codex

# 1. 仅格式化本次修改的前端文件（勿运行全仓 pnpm format）
npx prettier --write <你改动的文件...>

# 2. 类型检查与双版本渲染包构建
pnpm typecheck && pnpm build:renderer && pnpm build:renderer:agent

# 3. 关键契约与核心组件测试（亦可直接跑 pnpm test:unit）
pnpm vitest run \
  tests/config/whatsNewEntries.test.ts \
  tests/config/readmeParity.test.ts \
  tests/config/localeCoverage.test.ts \
  tests/config/localeParity.test.ts \
  tests/lib/registeredCommands.test.ts \
  tests/components/OiOiAccountPanel.test.tsx \
  tests/components/OiOiAccountPanel.agent.test.tsx \
  tests/components/OiOiModelConfigDialog.test.tsx \
  tests/components/OiOiTopUpDialog.test.tsx \
  tests/components/OiOiGroupBuyFlow.test.tsx \
  tests/components/ApiAccessPage.test.tsx \
  tests/components/modelVisualMeta.test.ts

# 4. Rust 格式、Clippy 与核心单测
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib oioi_account
cargo test --manifest-path src-tauri/Cargo.toml --lib edition

# 5. 空白字符与文档检查
git diff --check
```

---

## 四、GitHub Actions CI/CD 与 Cloudflare R2 分发

### 1. 核心工作流总览

| 工作流文件 | 触发条件 | 关键任务与产物 |
| --- | --- | --- |
| [ci.yml](../.github/workflows/ci.yml) | PR / `push main` / 每周定时 / 手动 | `changes` 路径过滤，按需执行前端类型/测试与 Rust 检查（定时与手动跑全量） |
| [release.yml](../.github/workflows/release.yml) | 推送 `v*` tag（或 `workflow_dispatch` 干跑，可选 `macos_runner`: `macos-latest` \| `macos-15`） | `whats-new-check` → `release`（Windows/Linux） + 单任务 `macos-release`（`MACOSX_DEPLOYMENT_TARGET=12.0`） → `publish-release`（`environment: release`，上传 GitHub Releases 并运行 [sync-release-r2.mjs](../scripts/sync-release-r2.mjs) 镜像至 `releases/oioi-codex/`） |
| [release-agent.yml](../.github/workflows/release-agent.yml) | 推送 `v*` / `gpt-v*` tag（或 `workflow_dispatch`，支持 `publish_r2` 与 `refresh_page_only` 快速刷新下载页） | 全程注入 `VITE_APP_EDITION=agent` + `tauri.agent.conf.json` + `--features agent-edition`：`whats-new-check` → `release` + `macos-release` → `publish-agent-r2`（发布至 `releases/oioi-gpt/` 并生成静态下载页 `index.html`，`--no-github-release-page`） |
| [sync-chatgpt-r2.yml](../.github/workflows/sync-chatgpt-r2.yml) | 每日 `04:00 UTC` 定时 / 手动（支持指定平台与强制重传） | 调用 [sync-chatgpt-r2.mjs](../scripts/sync-chatgpt-r2.mjs) 校验并同步 OpenAI 官方桌面端安装包（`macos-arm64` DMG、`windows-x64` / `windows-arm64` MSIX）至 `releases/chatgpt-desktop/` 并更新 `manifest.json` |

### 2. 辅助脚本职责（`scripts/`）

| 脚本 | 职责 |
| --- | --- |
| [run-edition-renderer.mjs](../scripts/run-edition-renderer.mjs) | 跨平台注入 `VITE_APP_EDITION=official\|agent` 执行 Vite `dev` / `build` |
| [sync-release-r2.mjs](../scripts/sync-release-r2.mjs) | 计算构建产物 SHA-256，生成 `downloads.json` 与 `r2-latest.json`（及代理版静态下载页），通过 S3 兼容接口上传 Cloudflare R2（设置 `AWS_REQUEST_CHECKSUM_CALCULATION=when_required`） |
| [sync-chatgpt-r2.mjs](../scripts/sync-chatgpt-r2.mjs) | 镜像官方 ChatGPT 桌面端安装包，校验包头魔数、`AppxManifest.xml` 与 SHA-256 后更新 `manifest.json` |
| [prepare-windows-vcruntime.ps1](../scripts/prepare-windows-vcruntime.ps1) | Windows 打包前自动定位并拷贝匹配 PE 架构的 VC++ 运行库 DLL（`vcruntime140.dll` 等） |

---

## 五、标准发版 SOP（6 处同步清单）

> **推送红线**：仅在用户明确要求提交并发版时，才执行 `git push` 与推 tag。跨仓接口联动改动必须**先发主站后端（测试 → 正式）并验收就绪，再发桌面端**。

1. **同步更新 6 处版本信息**：
   - [package.json](../package.json)（`"version"`）
   - [src-tauri/tauri.conf.json](../src-tauri/tauri.conf.json)（`"version"`）
   - [src-tauri/Cargo.toml](../src-tauri/Cargo.toml)（`version`）
   - [src-tauri/Cargo.lock](../src-tauri/Cargo.lock)（运行 `cargo check --manifest-path src-tauri/Cargo.toml` 自动刷新）
   - [CHANGELOG.md](../CHANGELOG.md)（在顶部补充新版本章节）
   - `src/whats-new/<版本>.json`（新增随包更新摘要，`zh` ≤ 40 字、`en` ≤ 100 字，最多 4 条）
2. **执行发布前校验**：至少通过 `cargo fmt --check`、`cargo clippy --lib -- -D warnings`、`whatsNewEntries.test.ts`、`registeredCommands.test.ts`、本次改动相关单测、`pnpm typecheck && pnpm build:renderer && pnpm build:renderer:agent`。
3. **提交到 `main`**：例如 `chore(release): v<版本>`。
4. **打标并显式推送**（严禁使用 `git push --tags`）：
   ```bash
   git tag v<版本>
   git push origin main
   git push origin v<版本>
   ```
   （如仅单独发布代理版，可推送 `gpt-v<版本>` 标签或在 Actions 手动触发 `release-agent.yml`。）
5. **验收发布结果**：在 GitHub Actions 确认 `Release` 与 `Release Agent Edition (OiOi-GPT)` 均完成构建与 R2 同步，核对公开更新清单：
   - 官方版：`https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-codex/latest.json`
   - 代理版：`https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-gpt/latest.json`
