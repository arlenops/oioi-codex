# OiOi-Codex 深度生态接入与开发交接指南

- **核对日期**：2026-12-03
- **仓库**：`/Users/arlen/code/moyan_codex`（远端 `https://github.com/arlenops/oioi-codex.git`）
- **当前版本**：`v0.4.2`（分支 `main`，固定双算力模式展示与去编辑按钮版）

本文件面向在 `moyan_codex` 窗口接手开发的工程师与 AI 助手，说明 OiOi-Codex 桌面端与 OIOI 主站、New API 中转站、Dulupay 收银台及 Cloudflare R2 分发之间的架构边界、现有代码、校验方法与发版 SOP。

---

## 一、当前落地与上线状态总览

| 模块 | 所在仓库 / 分支 | 当前版本 / 状态 | 线上与构建状态（2026-12-03 核对） |
| --- | --- | --- | --- |
| **OiOi-Codex 桌面端** | `/Users/arlen/code/moyan_codex` (`main`) | `v0.4.2` | 已完成 `模型`/`工单` 页及固定双算力模式展示精简，准备推送发布 `v0.4.2` |
| **OIOI 主站后端 & 管理后台** | `/Users/arlen/code/moyan_ai-decimal-points` (`codex/moyan`) | 已上线订阅升级版 | 已上线 New API 原生订阅客户端、防重绑定、升级分组降级纠偏及管理后台绑定 UI |
| **OIOI 独立官网首页** | `/Users/arlen/code/moyan_ai-decimal-points` (`oioi_home`) | `dc4e8473-codex1` | 已发布至 `https://oioibot.com/` |
| **New API 中转站** | 独立产品（`https://api.oioibot.com`，S2） | 原版 `v1.0.0-rc.52` | **零改源码**；通过管理员 PAT（需含 `billing:read`、`billing:write`）+ 托管子账号 User PAT（已含 `wallet:read`）编排订阅套餐 |

### 订阅模式切换与端到端实测核对项
1. 确认在 `https://api.oioibot.com` 已完成支付合规条款确认（Compliance Terms）、订阅套餐创建启用，且配置给主站的管理员 PAT 具备 `user:read/write` 与 `billing:read/write` 权限。
2. 在正式站管理后台 `https://oioiart.com/app/codex`（「Codex 托管」）：通过「测试连接」确认 `订阅接口: 就绪`；在「订阅套餐」页签绑定 New API 订阅套餐并设置人民币售价上架（历史按量额度包已全面下线，仅保留历史订单对账）。
3. 桌面端 `v0.4.0` 发布后执行端到端实测：OAuth2 PKCE 登录 → 自动创建托管子账号 `cdx_u<userId>` → 购买订阅套餐 & Dulupay 支付 → 订阅绑定与升级分组自动对齐 → 桌面端展示订阅状态与周期额度。

---

## 二、总体架构与安全/账务隔离设计

```mermaid
flowchart LR
    User["用户"] --> App["OiOi-Codex 桌面端\n(Tauri v2 · ~/.oioi-codex)"]
    User -.系统浏览器 OAuth2 登录 / Dulupay 付款.-> OIOIWeb["OIOI 统一登录与收银\n(oioiart.com / www.oioiai.net)"]

    App -->|"1. PKCE 登录 + 回环回调\n2. Bearer codex_access 调 /api/codex/*"| Backend["S1: moyan_oioi 后端 (0.10.23)\n(认证 · 托管编排 · Dulupay 订单 · /app/codex)"]
    App -->|"3. 写入 ~/.codex/config.toml & auth.json\n仅持有托管 sk- API Key (provider: oioi-managed)"| CodexCLI["本机 Codex CLI"]
    CodexCLI -->|"4. 模型推理 (/v1/responses)"| NewAPI["S2: api.oioibot.com\n(New API v1.0.0-rc.52 原版)"]

    Backend -->|"管理员 PAT (AES-256-GCM)\n建子账号 / 查订阅套餐 / 绑定订阅"| NewAPI
    Backend -->|"子账号 User PAT (AES-256-GCM)\n建换 Key / 切分组 / 查订阅与余额用量"| NewAPI
    Backend -.加密凭证 / 桌面会话 / 订单.-> DB[("OIOI SQLite")]
```

### 关键机制速记
1. **同一 OiOi 账号，独立桌面会话（不劫持浏览器 Cookie）**：
   - 客户端在 `127.0.0.1:<随机端口>/callback` 起本地回调（兼容 `oioi-codex://auth/callback`），走 `https://oioiart.com/oauth/authorize`（`client_id=oioi-codex`，强制 S256 PKCE）。
   - 换回的桌面会话保存在 `~/.oioi-codex/oioi_session.json`：`accessToken` 为 2 小时短效 JWT（`TokenUse="codex_access"`，服务端校验拒绝越权调用画布与管理后台接口），`refreshToken` 为 90 天轮换令牌（服务端存 SHA-256 于 `codex_desktop_sessions`）。
   - 主站网页重复登录或登出递增用户 `session_version` 时，**不会把已登录的桌面端踢下线**；用户在 `oioiart.com` 或通过官网桥接过登录态时，桌面端授权可免密秒过。
2. **双层令牌与隔离托管子账号（绝不踩坏个人 New API 账号）**：
   - 首次启用/引导时，主站后端用管理员 PAT 在 New API 新建专属普通子账号 `cdx_u<userId>`（随机 32 位高强度密码），再用该子账号执行一次性登录 + `access_token.generate` 签发持久化最小权限 User PAT 并立刻登出临时会话。
   - 管理员 PAT、子账号密码与 User PAT 全部在服务端 AES-256-GCM 加密存库（`codex_newapi_settings` / `codex_managed_accounts`），**永不下发给桌面端**。
3. **Dulupay 支付与 API 站防重绑定订阅（不碰画布积分）**：
   - 订单以人民币分（`amount_fen`）结算，绑定 New API 原生 `SubscriptionPlan`（`newapi_plan_id`、`total_quota_units`、`duration_unit`/`duration_value`、`quota_reset_period`、`upgrade_group` 等，支持周期限额与 `total_amount = 0` 不限额度），与画布 `points.Amount`（0.01 积分）完全隔离；复用主站 Dulupay 商户配置收款，走独立回调 `/api/codex/pay/dulupay/notify` 与回跳页 `/codex/pay/return`。
   - 付款成功后**前置快照防重绑定**：先拉取 `GET /api/subscription/admin/users/:id/subscriptions` 并将既有订阅 ID 列表落盘至 `codex_orders.pre_fulfill_sub_ids_json`（状态 `binding`），再调用 `POST /api/subscription/admin/users/:id/subscriptions` 创建用户订阅；重试或超时恢复时先核对上游是否已产生未被本地其他订单认领的新订阅 ID（`newapi_subscription_id`），绝不盲目重复绑定，并自动将受控 `sk-` Token 对齐至订阅 `upgrade_group`。历史按量额度包（`quota_pack`）仅在历史已付款订单重试补发时走原兑换码流程兜底。

---

## 三、本仓库代码地图（`moyan_codex`）

### Rust 后端 (`src-tauri/`)
- [src-tauri/src/oioi_account.rs](src-tauri/src/oioi_account.rs)：核心业务实现：
  - 常量：`DEFAULT_OIOI_ORIGIN = "https://oioiart.com"`、`OIOI_CLIENT_ID = "oioi-codex"`、`OIOI_MANAGED_PROVIDER_ID = "oioi-managed"`、`DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX = "DESKTOP_ZH_UNLOCK_REQUIRED:"`、本地会话文件 `oioi_session.json`。
  - OAuth2 PKCE + RFC 8252 本地回环服务、令牌自动刷新（`OIOI_SESSION_LOCK` 防并发双刷重放失效）、HTTP 客户端与错误提取。
  - 「免代理一键汉化」永久买断权益守卫：在 `oioi_session.json` 持久化 `desktop_zh_entitlement` 及其与 `origin`、`user.id`、`refresh_token` 摘要、`paywall_enabled`、`unlocked` 绑定的 SHA-256 签名（token 轮换时重签，撤权/登出/401 自动复位本地开关），严格拦截 `get_desktop_zh_launch`、`set_desktop_zh_launch` 与 `open_desktop_app`，并提供 `create_desktop_zh_order` 下单接口。
  - 将受控配置（`base_url`、`model`、`sk-...` API Key）通过既有 `ProviderService` + `SyncProviderParams` 写入 `oioi-codex.db` 并同步 `~/.codex/config.toml` 与 `~/.codex/auth.json`，默认兜底模型 `gpt-6-sol`。
  - 额度包查询、下单、系统浏览器打开 `paymentUrl`（强校验 `https://`）、订单查重与历史订单读取。
  - 新手环境体检（macOS/Windows 探测 ChatGPT / Codex 桌面端安装、版本与内置 Codex 组件，以及 `~/.codex/config.toml` & `auth.json` 状态；Node.js ≥ 18 与 `codex` CLI 作为可选项展示）、一键启动桌面客户端，以及真实连通性测速（探活 OiOi `/api/health` 及 New API `/v1/models`）。
- [src-tauri/src/commands/oioi_account.rs](src-tauri/src/commands/oioi_account.rs)：导出全部 20 个 `#[tauri::command]`（账号编排、订阅订单、环境与客户端启动、模型定价、工单与站内信）。
- [src-tauri/src/commands/misc.rs](src-tauri/src/commands/misc.rs)：新增 `RuntimeBinaryProbe` 与跨平台 `probe_runtime_binary`（Unix 登录 shell PATH + Homebrew/Volta/fnm/nvm 回退，Windows 走 `effective_path_string` + `run_probe_version_command` 超时保护）。
- [src-tauri/src/commands/mod.rs](src-tauri/src/commands/mod.rs)、[src-tauri/src/lib.rs](src-tauri/src/lib.rs)：模块导出与 `.invoke_handler(...)` 命令注册。
- [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json#L64-L70)：Tauri Updater 配置为 **R2 `latest.json` 优先，GitHub Releases 回退**。

### 前端 React (`src/`)
- [src/lib/api/oioiAccount.ts](src/lib/api/oioiAccount.ts)：全部 TypeScript DTO 类型、`OIOI_ORIGIN_PRESETS`（正式站 `oioiart.com` / 测试站 `www.oioiai.net`）及 `oioiAccountApi` invoke 封装。
- [src/components/oioi/OiOiAccountPanel.tsx](src/components/oioi/OiOiAccountPanel.tsx)：Codex 主界面顶部的 OiOi 生态账号控制卡（登录/登出、同步状态、当前订阅套餐/周期进度与到期剩余天数展示、线路分组切换、模型切换与「立即开始」一键启动 Codex 桌面端按钮、一键重置 Key、打开订阅购买与环境体检弹窗）。
- [src/components/oioi/OiOiTopUpDialog.tsx](src/components/oioi/OiOiTopUpDialog.tsx)：订阅套餐选购（周期/重置规则/升级分组/限购提示/一键跳转开票工单）、Dulupay 下单、每 2 秒自动轮询支付/绑定状态与历史订阅记录弹窗。
- [src/components/oioi/TicketsPage.tsx](src/components/oioi/TicketsPage.tsx)：原生工单与站内信页面（复用主站 `/api/codex/portal/*` 接口，与官网 `oioibot.com` 及 `/app/portal` 后台实时互通，支持未读红点同步、邮箱认证跳转提醒与对公/开票申请预设分类）。
- [src/components/oioi/subscriptionFormat.ts](src/components/oioi/subscriptionFormat.ts)：订阅周期、重置频率、到期剩余天数与短 USD 额度格式化纯函数模块。
- [src/components/oioi/OiOiEnvCheckDialog.tsx](src/components/oioi/OiOiEnvCheckDialog.tsx)：新手环境体检弹窗（macOS/Windows 检测 ChatGPT / Codex 桌面端及内置 Codex 组件，Node.js 与 Codex CLI 降级为可选项，检测 `~/.codex/` 托管配置并支持一键打开 ChatGPT 桌面端或测试网关连通性）。
- [src/components/providers/mode/SwitchModePanel.tsx](src/components/providers/mode/SwitchModePanel.tsx) 与 [src/App.tsx](src/App.tsx#L1627-L1668)：`modeAppId === "codex"` 时在路由/供应商面板顶部挂载 `OiOiAccountPanel` 并联动刷新 `["providers", "codex"]`。

### 发版与 R2 分发
- [scripts/sync-release-r2.mjs](scripts/sync-release-r2.mjs)：基于构建产物生成带 SHA-256 的 `downloads.json` 与指向 R2 资产的 `r2-latest.json`，并上传至 `s3://<bucket>/releases/oioi-codex/`（已配置 `AWS_REQUEST_CHECKSUM_CALCULATION=when_required`、`AWS_RESPONSE_CHECKSUM_VALIDATION=when_required`，以及 `R2_ENDPOINT` 尾部斜杠与可选 `/<bucket>` 后缀清理）。
- [scripts/sync-chatgpt-r2.mjs](scripts/sync-chatgpt-r2.mjs) 与 [.github/workflows/sync-chatgpt-r2.yml](.github/workflows/sync-chatgpt-r2.yml)：每日定时及手动触发同步 OpenAI 官方 ChatGPT 桌面端安装包（`macos-arm64` `.dmg`、`windows-x64` / `windows-arm64` `.msix`），校验包头魔数、`AppxManifest.xml` 与 `SHA-256` 后上传至 `s3://<bucket>/releases/chatgpt-desktop/` 并更新 `manifest.json`。
- [.github/workflows/release.yml](.github/workflows/release.yml#L843-L1046)：`publish-release` 绑定 `environment: release`、检出源码与 Node.js 20，在上传 GitHub Releases 后执行 `node scripts/sync-release-r2.mjs --upload`。
- [src/whats-new/0.2.0.json](src/whats-new/0.2.0.json) 与 [CHANGELOG.md](CHANGELOG.md)：`0.2.0` 更新摘要与变更记录。

---

## 四、Tauri Command 与主站 HTTP 接口对照

### 1. 桌面端 Tauri Commands（22 个）

| Command 名 | 前端封装 (`oioiAccountApi`) | 对应后端路径 | 主要职责 |
| --- | --- | --- | --- |
| `oioi_account_get_session` | `getSession()` | 本地读取 | 读取 `~/.oioi-codex/oioi_session.json` 会话概要 |
| `oioi_account_login` | `login(origin?)` | `/oauth/authorize` → `POST /api/codex/auth/exchange` → `GET /api/codex/bootstrap` | 浏览器 PKCE 登录并立即引导写入 `oioi-managed` 到本地 `~/.codex/` |
| `oioi_account_bootstrap` | `bootstrap()` | `GET /api/codex/bootstrap` | 已登录态重新拉取托管实例信息与新 Key 写入本地 Codex 配置 |
| `oioi_account_status` | `status()` | `GET /api/codex/status` | 刷新托管子账号当前订阅状态（`subscription`）、钱包余额与线路分组选项 |
| `oioi_account_switch_group` | `switchGroup(group)` | `PUT /api/codex/group` | 在服务端切换托管令牌分组并更新可用模型 |
| `oioi_account_set_model` | `setModel(model)` | 本地 DB & TOML 更新 | 更新 `oioi-managed` 当前模型并重写入 `~/.codex/config.toml` |
| `oioi_account_rotate_key` | `rotateKey()` | `POST /api/codex/key/rotate` | 服务端新建并启用新 `sk-` Key（禁用旧 Key），同步写入本地 `auth.json` |
| `oioi_account_logout` | `logout()` | `POST /api/codex/auth/logout` | 吊销服务端 `codex_desktop_sessions` 并删除本地 `oioi_session.json` |
| `oioi_account_list_plans` | `listPlans()` | `GET /api/codex/plans` | 获取已上架且上游启用的订阅套餐列表及当前环境 Dulupay 可用状态 |
| `oioi_account_create_order` | `createOrder(planId)` | `POST /api/codex/orders` | 预检限购与上游启用状态后创建 `CX...` 订单并返回签名 `paymentUrl` |
| `oioi_account_create_desktop_zh_order` | `createDesktopZhOrder()` | `POST /api/codex/features/desktop-zh/order` | 创建或复用「免代理一键汉化」永久买断订单并拉起系统浏览器付款 |
| `oioi_account_open_payment_url` | `openPaymentUrl(url)` | 本地调用系统浏览器 | 校验 `https://` 后拉起系统浏览器付款 |
| `oioi_account_get_order` | `getOrder(orderNo)` | `GET /api/codex/orders/:orderNo` | 轮询订单支付状态、订阅绑定结果、最新 `subscription` 与余额 |
| `oioi_account_list_orders` | `listOrders()` | `GET /api/codex/orders` | 查询近期 Codex 订阅订单记录（兼容历史按量包订单） |
| `oioi_account_check_environment` | `checkEnvironment()` | 本地探测 | 体检 ChatGPT / Codex 桌面端（及内置组件）、可选 Node.js/CLI 与 `~/.codex/` 配置完整性 |
| `oioi_account_open_desktop_app` | `openDesktopApp()` | 本地启动客户端 | 在 macOS/Windows 白名单探测后直接拉起已安装的 ChatGPT / Codex 桌面端 |
| `oioi_account_get_desktop_installer_info` | `getDesktopInstallerInfo()` | R2 `releases/chatgpt-desktop/manifest.json` | 查询当前 OS/架构在 R2 上的 ChatGPT 桌面端高速镜像信息（含版本、大小、SHA-256），失败时回退官方下载页 |
| `oioi_account_download_desktop_installer` | `downloadDesktopInstaller()` | 流式下载 R2 镜像 | 流式下载安装包至系统下载目录并实时推送进度事件，校验大小与 `SHA-256` 后自动打开安装包 |
| `oioi_account_test_connectivity` | `testConnectivity()` | OiOi `/api/health` + New API `/v1/models` | 分别测量当前站健康与本地所配托管网关鉴权/模型数量/延迟 |
| `oioi_account_list_model_pricing` | `listModelPricing()` | `https://api.oioibot.com/api/pricing` | 拉取当前网关可见模型计费表、供应商标签与分组倍率并标注默认模型 |
| `oioi_account_get_portal_inbox` | `getPortalInbox()` | `GET /api/codex/portal/inbox` | 读取当前账号近 50 条历史工单、有效站内信、未读计数及邮箱认证状态 |
| `oioi_account_create_ticket` | `createTicket(category, content)` | `POST /api/codex/portal/tickets` | 校验板块与 5–2000 字内容及已认证邮箱后提交工单（与官网工单共库） |
| `oioi_account_mark_portal_inbox_read` | `markPortalInboxRead()` | `POST /api/codex/portal/inbox/read` | 批量将未读工单回复与站内信标为已读并刷新未读计数 |

### 2. 主仓库服务端对照索引（跨仓排障参考）
主仓库路径统一在 `/Users/arlen/code/moyan_ai-decimal-points`（本窗口仅作对照阅读，修改需另行授权）：
- New API 原版客户端与模型：`moyan_oioi/backend/internal/codexnewapi/client.go`、`moyan_oioi/backend/internal/models/codex.go`
- 服务端 HTTP 接口：`codex_auth.go`（登录换证/刷新/登出）、`codex.go`（托管引导/余额/切分组/轮换 Key）、`codex_admin.go`（后台配置/连接诊断/子账号修复/启禁用/赠额/踢线）、`codex_pay.go`（下单/Dulupay 回调与回跳/两阶段兑换码发货）、`codex_pay_admin.go`（套餐 CRUD/订单与重试发货）、`server.go`、`sso.go`、`oidc.go`、`email_alerts.go`
- 管理后台与支付回跳前端：`moyan_oioi/web/src/pages/CodexManagementPage.tsx`（`/app/codex`）、`moyan_oioi/web/src/pages/CodexPayResultPage.tsx`（`/codex/pay/return`）
- 官网首页与 Nginx 规则：`oioi_home/index.html`、`moyan_oioi/deploy/nginx/oioiart.top.conf`、`.inc`、`oioibot.com.conf`
- 历史与规划记录：`docs/planning/oioi-codex-ecosystem-integration.md`、`docs/history/deployments/prod-codex-ecosystem-2026-11-30.md`

---

## 五、常用开发、校验与发版流程

### 日常开发与本地调试
```bash
cd /Users/arlen/code/moyan_codex
pnpm install
pnpm tauri dev
```
如需在客户端内测联调测试环境 `https://www.oioiai.net`，可在 `OiOiAccountPanel` 选择环境预设 `测试站 (www.oioiai.net)`（正式发版默认正式站 `https://oioiart.com`）。

### 提交前必跑校验
```bash
cd /Users/arlen/code/moyan_codex

# 1. 前端类型、构建与关键契约测试
pnpm typecheck
pnpm build:renderer
pnpm vitest run tests/config/whatsNewEntries.test.ts tests/config/readmeParity.test.ts tests/lib/registeredCommands.test.ts

# 2. 仅格式化本次改动的前端文件（勿运行全仓 pnpm format）
npx prettier --write <你改动的文件...>

# 3. Rust 格式、跨平台 Clippy 与核心单测
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib oioi_account
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::misc::tests

# 4. Dry-run R2 同步脚本（使用临时目录验证后清理）
git diff --check
```

> **备注**：仓库内 `knip` 当前存在既有未使用导出/文件提醒（如 `scripts/generate-download-manifest.mjs`、`scripts/rewrite-updater-manifest.mjs`、`src/config/oioiPreset.ts` 中的 `isOiOiApiHost` 等），改动前请用 `pnpm knip` 核对是否由本次提交新增。

### 发版 SOP（仅在用户明确要求发布时推送）
1. 在 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 升级版本号，运行 `cargo check --manifest-path src-tauri/Cargo.toml` 同步 `src-tauri/Cargo.lock`。
2. 在 `CHANGELOG.md` 顶部补充新版本条目，并新增 `src/whats-new/<版本>.json`（`zh` ≤ 40 字、`en` ≤ 100 字，最多 4 条），通过 `pnpm vitest run tests/config/whatsNewEntries.test.ts`。
3. 提交 `release: <版本>` 到 `main`（或合并特性分支后提交到 `main`）。
4. 在用户明确授权后推送主分支与新标签：
   ```bash
   git push origin main
   git tag -a v<版本> -m "Release v<版本>"
   git push origin v<版本>
   ```
5. 在 `https://github.com/arlenops/oioi-codex/actions` 检查审批、全平台构建及 `Sync release assets & manifests to Cloudflare R2` 是否成功；随后可核对 `https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-codex/downloads.json` 与 `latest.json`。

---

## 六、后续可选演进方向（未排期待定，需用户需求后再实施）

以下方向**未排期、勿自行开发**：
- 客户端内嵌订阅周期消耗与分日调用趋势图表；
- 卡密兑换 / 新人体验订阅等活动入口（当前架构已明确暂不开启）；
- `oioi-codex://` 自定义协议在已签名/公证安装包下的深链优先回调优化。
