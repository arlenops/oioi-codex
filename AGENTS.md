# AGENTS.md — OiOi-Codex 独立仓库工作约束

开始任务前请完整阅读本文件，再查阅 [OiOi 生态接入与交接指南](docs/oioi-ecosystem-integration-zh.md)。

## 1. 仓库定位与分支规则

- 本仓库为 **OiOi-Codex** 独立桌面端项目，本地工作目录为 `/Users/arlen/code/moyan_codex`，远端仓库为 `https://github.com/arlenops/oioi-codex.git`。
- 本项目基于 [CC Switch](https://github.com/farion1231/cc-switch) (MIT) 改造，**仅管理 Codex**（移除或隐藏的多应用能力不得回流），深度集成 OiOi 账号系统、New API 托管与按量美元额度包。
- 默认开发与发布分支为 `main`（当前已发版本 `v0.2.0` @ `339aae34`；历史特性分支 `feat/oioi-ecosystem-auth` 已快进合入 `main`）。开始任务前先核对：
  ```bash
  pwd
  git status -sb
  git branch --show-current
  ```
- **推送红线**：只有用户明确要求推送 GitHub 时，才执行 `git push`（含标签）。本地提交、测试或修复不代表推送授权；推送标签请显式执行 `git push origin v<版本>`，不要使用 `git push --tags`。
- **上游合入红线**：严禁直接合入原版 CC Switch 的 `main` / `develop` 覆盖 OiOi 品牌、`Codex-only` 裁剪、`oioi-codex` 独立数据目录（`~/.oioi-codex`）及 OiOi 账号体系。

## 2. 跨仓库与系统边界

- **兄弟主仓库**：OiOi 后端（`moyan_oioi`）、管理后台（`/app/codex`）、无限画布（`moyan_aitu`）与独立官网首页（`oioi_home`）位于 `/Users/arlen/code/moyan_ai-decimal-points`（分支 `codex/moyan`）。
  - 在本窗口默认**不擅自修改、提交或部署**主仓库 `/Users/arlen/code/moyan_ai-decimal-points`（及同机工作树 `/Users/arlen/code/moyan_ai-unified`、`/Users/arlen/code/moyan_ai`）。
  - 如需求必须联动主站接口，先取得用户明确授权，再阅读 `/Users/arlen/code/moyan_ai-decimal-points/AGENTS.md` 与 `/Users/arlen/code/moyan_ai-decimal-points/docs/planning/oioi-codex-ecosystem-integration.md`。
- **New API 中转站**：生产 API 站为 `https://api.oioibot.com`（原版 `QuantumNous/new-api v1.0.0-rc.52`，**零改源码**）。桌面端**严禁**直连 New API 管理员接口，也**严禁**在客户端持久化任何 New API 管理员 PAT 或托管子账号 User PAT。
- **在线联调前先确认配置与发版状态**：服务端 `0.10.23`（`www.oioiai.net` / `oioiart.com`）已具备全部 `/api/codex/*` 路由，但正式环境管理员 PAT 需在正式站后台 `/app/codex`（「Codex 托管」）配置启用；不要随意对生产站点发起真实支付订单或破坏性测试。

## 3. 安全与本地数据边界

- **本地数据目录**：`~/.oioi-codex/`（主数据库 `oioi-codex.db`、会话文件 `oioi_session.json`），与 `~/.cc-switch` 完全隔离，不迁移也不读写 `~/.cc-switch`。
- **认证与令牌边界**：
  - 登录走标准 **OAuth2 PKCE（S256）+ RFC 8252 本地回环回调**（`http://127.0.0.1:<port>/callback`，兼容 `oioi-codex://auth/callback`），**绝不**劫持或读取浏览器 Cookie。
  - `oioi_session.json` 仅保存桌面端 `accessToken`（2h JWT，`TokenUse="codex_access"`）与 90 天滚动 `refreshToken`，刷新受 `OIOI_SESSION_LOCK` 互斥保护；仅接受 `https://`（或本机回环 `http://localhost` / `http://127.0.0.1`）作为 `origin`。
  - 托管供应商 ID 固定为 `oioi-managed`（见 [oioi_account.rs](src-tauri/src/oioi_account.rs#L25)），写入本机 `~/.codex/config.toml` 与 `~/.codex/auth.json` 的只有该用户的托管 `sk-...` API Key，不能篡改或清除用户手动维护的其他第三方供应商配置。
- **支付安全**：购买按量美元额度包时，仅用系统浏览器打开服务端返回并校验过 `https://` 的 `paymentUrl`，由 `moyan_oioi` 后端完成 Dulupay 验签与 New API 两阶段兑换码发货，客户端仅轮询 `/api/codex/orders/:orderNo` 获取状态并刷新余额。
- **保密红线**：任何文档、代码注释、测试夹具和日志不得写入真实账号密码、JWT Secret、管理员/用户 PAT、Dulupay 密钥、R2 Secret 或服务器口令。

## 4. 代码、检查与发版规范

- **Tauri 命令契约**：新增、删除或改名任何 `#[tauri::command]` 后，必须同步更新 `src-tauri/src/lib.rs` 注册表，并运行 `pnpm vitest run tests/lib/registeredCommands.test.ts`。
- **Rust 规范**：
  - 修改 `src-tauri/` 后必须通过 `cargo fmt --check --manifest-path src-tauri/Cargo.toml` 与 `cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings`。
  - 注意 `#[cfg(target_os = "windows")]` 与非 Windows 分支的变量可变性及函数签名一致（避免 macOS 编译无警告但 Windows CI 因 `-D warnings` 报 `unused_mut` 或参数类型不一致）。
  - 执行异步文件/命令探测时遵循既有 `tool_discovery` / `CommandDeadline` / `spawn_blocking` 模式，勿阻塞 Tokio 主线程或前端 UI。
- **前端规范**：
  - 修改前端代码后必须通过 `pnpm typecheck` 与 `pnpm build:renderer`。
  - **禁止对全仓库执行 `pnpm format`**（仓库内存在上游未按本地 Prettier 格式化的既有文件，全量格式化会污染大量无关 diff）；仅对本次修改或新增的文件执行 `npx prettier --write <files>`。
- **README 一致性**：仓库存在 `tests/config/readmeParity.test.ts`，强校验 `README.md` 及 7 份多语言 README 的标题层级、语言切换条和链接完全同步。若确实需要改动 `README*.md`，必须 8 份同步更新并跑通该测试；日常生态说明与架构交接优先写入 [docs/oioi-ecosystem-integration-zh.md](docs/oioi-ecosystem-integration-zh.md)。
- **发版清单与 CI 工作流**：
  - 每次发版前必须同步更新 6 处：`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`（经 `cargo check` 刷新）、`CHANGELOG.md`、以及 `src/whats-new/<版本>.json`。
  - **What's New 校验注意**：虽然 `src/whats-new/README.md` 文字中提到 4 种语言，实际代码与校验测试（[whatsNew.ts](src/lib/whatsNew.ts#L11) 与 [whatsNewEntries.test.ts](tests/config/whatsNewEntries.test.ts#L9-L13)）检查 `zh`（≤ 40 字符）与 `en`（≤ 100 字符），每版最多 4 条；必须运行 `pnpm vitest run tests/config/whatsNewEntries.test.ts` 通过后才能推 tag。
  - `.github/workflows/release.yml` 仅在推送 `v*` tag 时构建全平台包、生成 `latest.json` 并由 `scripts/sync-release-r2.mjs` 镜像至 Cloudflare R2（`publish-release` 任务绑定 `environment: release` 注入 `R2_*` Secrets，并设置 `AWS_REQUEST_CHECKSUM_CALCULATION=when_required`）。

## 5. 按任务阅读导航

| 任务场景 | 必读文件 |
| --- | --- |
| 接手项目、理清前后端/官网/R2 协作与当前状态 | [OiOi 生态接入与交接指南](docs/oioi-ecosystem-integration-zh.md) |
| 修改桌面端登录、托管同步、下单或环境体检后端 | [oioi_account.rs](src-tauri/src/oioi_account.rs)、[commands/oioi_account.rs](src-tauri/src/commands/oioi_account.rs)、[misc.rs](src-tauri/src/commands/misc.rs) |
| 修改前端账号卡片、购包弹窗或环境体检弹窗 | [oioiAccount.ts](src/lib/api/oioiAccount.ts)、[OiOiAccountPanel.tsx](src/components/oioi/OiOiAccountPanel.tsx)、[OiOiTopUpDialog.tsx](src/components/oioi/OiOiTopUpDialog.tsx)、[OiOiEnvCheckDialog.tsx](src/components/oioi/OiOiEnvCheckDialog.tsx) |
| 准备新版本发版、更新摘要与 R2 自动更新镜像 | [release.yml](.github/workflows/release.yml)、[sync-release-r2.mjs](scripts/sync-release-r2.mjs)、[src/whats-new/README.md](src/whats-new/README.md)、[CHANGELOG.md](CHANGELOG.md) |
| 修改多语言 README | [README.md](README.md)、[README_ZH.md](README_ZH.md)、[readmeParity.test.ts](tests/config/readmeParity.test.ts) |
