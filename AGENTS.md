# AGENTS.md — OiOi-Codex / OiOi-GPT 独立仓库工作约束

开始任务前请完整阅读本文件，再按顺序查阅 [AI_HANDOFF.md](AI_HANDOFF.md)、[docs/README.md](docs/README.md)、[桌面端架构总览](docs/architecture-zh.md) 与 [OiOi 生态接入与跨仓契约](docs/oioi-ecosystem-integration-zh.md)。

## 1. 仓库定位与分支规则

- 本仓库为 **OiOi 桌面端客户端**独立项目（本地目录 `/Users/arlen/code/moyan_codex`，远端 `https://github.com/arlenops/oioi-codex.git`，**公开仓库**）。
- 基于 [CC Switch](https://github.com/farion1231/cc-switch) (MIT) 改造，**仅管理 Codex**（移除或隐藏的多应用视图与聚合模式不得回流），并通过同一套源码双版本编译：
  - 默认编译：官方版 **OiOi-Codex**（订阅、拼团、内嵌扫码、汉化买断）
  - `--features agent-edition` + `VITE_APP_EDITION=agent`：代理推广版 **OiOi-GPT**（卡密核销、`?channel=agent` 隔离防跳单）
- 默认开发与发布分支为 `main`（当前基线 **`v0.4.64`** @ `36d957dc`）。开始任务前先核对：
  ```bash
  pwd
  git status -sb
  git branch --show-current
  ```
- **推送红线**：只有用户明确要求推送 GitHub 时，才执行 `git push`（含标签）。本地提交、测试或修复不代表推送授权；推送标签请显式执行 `git push origin v<版本>`（或 `gpt-v<版本>`），不要使用 `git push --tags`。
- **上游合入红线**：严禁直接合入原版 CC Switch 的 `main` / `develop` 覆盖 OiOi 品牌、`Codex-only` 裁剪、`oioi-codex` 独立数据目录（`~/.oioi-codex`）及 OiOi 账号体系。

## 2. 跨仓库与系统边界

- **兄弟主仓库**：OiOi 后端（`moyan_oioi`）、管理后台（`/app/codex`）、无限画布（`moyan_aitu`）与独立官网首页（`oioi_home`）位于单一目录 `/Users/arlen/code/moyan_ai`（分支 `codex/moyan`，基线 `0.10.40`；原 `moyan_ai-decimal-points` / `moyan_ai-unified` 工作树已清理）。
  - 在本窗口默认**不擅自修改、提交或部署**主仓库 `/Users/arlen/code/moyan_ai`。
  - 如需求必须联动主站接口，先取得用户明确授权，再阅读 `/Users/arlen/code/moyan_ai/AGENTS.md`、`/Users/arlen/code/moyan_ai/AI_HANDOFF.md` 与 `/Users/arlen/code/moyan_ai/docs/features/codex/ecosystem-architecture.md`。
- **New API 中转站**：生产 API 站为 `https://api.oioibot.com`（原版 `QuantumNous/new-api`，**零改源码**）。桌面端**严禁**直连 New API 管理员接口，也**严禁**在客户端持久化任何 New API 管理员 PAT 或托管子账号 User PAT。
- **在线联调红线**：不要随意对生产站点发起真实支付订单、卡密核销或破坏性测试；跨仓接口改动必须**先发主站后端并验收就绪，再发桌面端**。

## 3. 安全与本地数据边界

- **本地数据目录**：`~/.oioi-codex/`（主数据库 `oioi-codex.db` Schema v29、会话文件 `oioi_session.json`），与 `~/.cc-switch` 完全隔离，不迁移也不读写 `~/.cc-switch`。
- **认证与令牌边界**：
  - 登录走内嵌防探测 OAuth 窗口（`oioi-oauth-login`）+ **S256 PKCE + RFC 8252 本地回环回调**（`http://127.0.0.1:<port>/callback`，兼容 `oioi-codex://` / `oioi-gpt://`），绝不劫持或读取浏览器 Cookie；代理版须全程透传 `?channel=agent`。
  - `oioi_session.json` 仅保存桌面端 `accessToken`（2h JWT，`TokenUse="codex_access"`）、90 天滚动 `refreshToken` 与多因素 SHA-256 签名的 `desktop_zh_entitlement`，刷新受 `OIOI_SESSION_LOCK` 互斥保护。
  - 托管供应商 ID 固定为 `oioi-managed`（见 [oioi_account.rs](src-tauri/src/oioi_account.rs#L33)），写入本机 `~/.codex/config.toml` 与 `~/.codex/auth.json` 的只有该用户的托管 `sk-...` API Key，不能篡改或清除用户手动维护的其他第三方供应商配置。
- **支付与买断安全**：订阅与免代理汉化买断优先走服务端 `mapi.php` 客户端内扫码；降级打开内嵌支付窗或系统浏览器时必须强校验 `https://`，由 `moyan_oioi` 后端完成 Dulupay 验签与前置快照防重绑定发货。两人拼团定价/9 折/5% 退费手续费全由服务端计算。
- **内置绘图能力**：内置原生 stdio MCP `oioi_image`（[mcp_image_server.rs](src-tauri/src/mcp_image_server.rs)）与离线 `builtin:chatgpt-image` Skill，启动自动安装/升级，复用 `$CODEX_HOME/config.toml` 与 `auth.json`。
- **公开仓库保密红线**：`arlenops/oioi-codex` 为公开仓库。任何文档、代码注释、测试夹具和日志**严禁**写入服务器 IP、SSH 端口、宿主机部署路径、真实账号密码、JWT Secret、管理员/用户 PAT、Dulupay 密钥或 R2 Secret。

## 4. 代码、检查与发版规范

- **Tauri 命令契约**：新增、删除或改名任何 `#[tauri::command]` 后，必须同步更新 `src-tauri/src/lib.rs` 注册表，并运行 `pnpm vitest run tests/lib/registeredCommands.test.ts`。
- **Rust 规范**：
  - 修改 `src-tauri/` 后必须通过 `cargo fmt --check --manifest-path src-tauri/Cargo.toml` 与 `cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings`。
  - 注意 `#[cfg(target_os = "windows")]` 与非 Windows 分支的变量可变性及函数签名一致（避免 Windows CI 因 `-D warnings` 报警告失败）。
  - 执行异步文件/命令探测时遵循既有 `tool_discovery` / `CommandDeadline` / `spawn_blocking` 模式，勿阻塞 Tokio 主线程或前端 UI。
- **前端规范**：
  - 修改前端代码后必须通过 `pnpm typecheck`、`pnpm build:renderer` 与 `pnpm build:renderer:agent`。
  - **禁止对全仓库执行 `pnpm format`**（仓库内存在上游未按本地 Prettier 格式化的既有文件）；仅对本次修改或新增的文件执行 `npx prettier --write <files>`。
- **README 一致性**：仓库存在 `tests/config/readmeParity.test.ts`，强校验 `README.md` 及 7 份多语言 README 的标题层级、语言切换条和链接完全同步。若确实需要改动 `README*.md`，必须 8 份同步更新并跑通该测试；日常文档优先写入 `docs/` 与 `AI_HANDOFF.md`。
- **发版清单与 CI 工作流**：
  - 每次发版前必须同步更新 6 处：`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`（经 `cargo check` 刷新）、`CHANGELOG.md`、以及 `src/whats-new/<版本>.json`。
  - **What's New 校验注意**：实际校验测试（[whatsNew.ts](src/lib/whatsNew.ts#L11) 与 [whatsNewEntries.test.ts](tests/config/whatsNewEntries.test.ts#L9-L13)）检查 `zh`（≤ 40 字符）与 `en`（≤ 100 字符），每版最多 4 条；必须跑通 `pnpm vitest run tests/config/whatsNewEntries.test.ts` 后才能推 tag。
  - 官方版由 [release.yml](.github/workflows/release.yml)（`v*` tag）发布至 R2 `releases/oioi-codex/`；代理版由 [release-agent.yml](.github/workflows/release-agent.yml)（`v*` / `gpt-v*` tag）发布至 R2 `releases/oioi-gpt/`；详见 [development-and-release-zh.md](docs/development-and-release-zh.md)。

## 5. 按任务阅读导航

| 任务场景 | 必读文件 |
| --- | --- |
| 快速接手、核对版本基线与禁区 | [AI_HANDOFF.md](AI_HANDOFF.md)、[docs/README.md](docs/README.md) |
| 评审桌面端整体框架、分层与 CC Switch 裁剪边界 | [docs/architecture-zh.md](docs/architecture-zh.md) |
| 理清前后端/官网/New API/R2 协作与 41 个 Tauri 命令 | [docs/oioi-ecosystem-integration-zh.md](docs/oioi-ecosystem-integration-zh.md) |
| 本地开发、双版本构建、测试与 CI/CD 发版 | [docs/development-and-release-zh.md](docs/development-and-release-zh.md)、[release.yml](.github/workflows/release.yml)、[release-agent.yml](.github/workflows/release-agent.yml)、[sync-release-r2.mjs](scripts/sync-release-r2.mjs) |
| 修改桌面端登录、托管同步、支付、拼团、卡密或环境体检后端 | [oioi_account.rs](src-tauri/src/oioi_account.rs)、[commands/oioi_account.rs](src-tauri/src/commands/oioi_account.rs)、[codex_desktop_zh.rs](src-tauri/src/codex_desktop_zh.rs)、[mcp_image_server.rs](src-tauri/src/mcp_image_server.rs)、[edition.rs](src-tauri/src/edition.rs)、[misc.rs](src-tauri/src/commands/misc.rs) |
| 修改前端账号面板、支付/拼团/卡密、API 页或模型选择 | [oioiAccount.ts](src/lib/api/oioiAccount.ts)、[OiOiAccountPanel.tsx](src/components/oioi/OiOiAccountPanel.tsx)、[OiOiTopUpDialog.tsx](src/components/oioi/OiOiTopUpDialog.tsx)、[OiOiGroupBuyInviteDialog.tsx](src/components/oioi/OiOiGroupBuyInviteDialog.tsx)、[OiOiRedeemDialog.tsx](src/components/oioi/OiOiRedeemDialog.tsx)、[ApiAccessPage.tsx](src/components/oioi/ApiAccessPage.tsx)、[OiOiEnvCheckDialog.tsx](src/components/oioi/OiOiEnvCheckDialog.tsx) |
| 修改多语言 README | [README.md](README.md)、[README_ZH.md](README_ZH.md)、[readmeParity.test.ts](tests/config/readmeParity.test.ts) |
