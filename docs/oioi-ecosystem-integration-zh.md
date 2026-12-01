# OiOi-Codex 深度生态接入与开发交接指南

**核对日期**：2026-12-01  
**仓库**：`/Users/arlen/code/moyan_codex`（远端 `https://github.com/arlenops/oioi-codex.git`）  
**基线版本**：`v0.2.0`（分支 `main`，提交 `339aae34`，标签 `v0.2.0`）

本文件面向在 `moyan_codex` 窗口接手开发的工程师与 AI 助手，说明 OiOi-Codex 桌面端与 OIOI 主站、New API 中转站、Dulupay 收银台及 Cloudflare R2 分发之间的架构边界、现有代码、校验方法与发版 SOP。

---

## 一、当前落地与上线状态总览

| 模块 | 所在仓库 / 分支 | 当前版本 / 提交 | 线上与构建状态（2026-12-01 核对） |
| --- | --- | --- | --- |
| **OiOi-Codex 桌面端** | `/Users/arlen/code/moyan_codex` (`main`) | `v0.2.0` (`339aae34`) | Phase 1–3 已合并至 `main` 并推送 `v0.2.0` tag；截至 2026-12-01 13:52 R2 上的 `downloads.json` / `latest.json` 仍返回 HTTP 404，需在 GitHub Actions 页面确认构建/审批与 `publish-release` 状态 |
| **OIOI 主站后端 & 管理后台** | `/Users/arlen/code/moyan_ai-decimal-points` (`codex/moyan`) | `0.10.23` (`dc4e8473`) | 已部署 S1 测试站（`https://www.oioiai.net`）与正式站（`https://oioiart.com`）；两库均已创建 5 张 `codex_*` 表并启用 `oioi-codex` OAuth 客户端 |
| **OIOI 独立官网首页** | `/Users/arlen/code/moyan_ai-decimal-points` (`oioi_home`) | `dc4e8473-codex1` | 已发布至 `https://oioibot.com/`，首屏已改为 OiOi-Codex 三语介绍与 R2 下载入口，Nginx CSP 已放行 R2 清单拉取 |
| **New API 中转站** | 独立产品（`https://api.oioibot.com`，S2） | 原版 `v1.0.0-rc.52` | **零改源码**；通过管理员 PAT + 托管子账号 User PAT 由 `moyan_oioi` 后端编排调用 |

### 尚待管理员初始化与端到端实测的事项
1. 登录正式站管理后台 `https://oioiart.com/app/codex`（「Codex 托管」），在「New API 信息」填入 `https://api.oioibot.com` 与管理员系统访问令牌（PAT）→ 点击「测试连接」并保存启用；并在「额度包套餐」配置按量美元额度包。
2. 在 GitHub Actions（`https://github.com/arlenops/oioi-codex/actions`）确认 `v0.2.0` 完成构建并上传安装包、`latest.json` 与 `downloads.json` 至 Cloudflare R2。
3. 上述就绪后，用真实客户端验证：OAuth2 PKCE 登录 → 自动创建托管子账号 `cdx_u<userId>` → 自动写入 `~/.codex/config.toml` / `auth.json` → 应用内购包 + Dulupay 支付 + 自动兑换加额 → 新手环境体检与 Codex CLI 对话连通性。

---

## 二、总体架构与安全/账务隔离设计

```mermaid
flowchart LR
    User["用户"] --> App["OiOi-Codex 桌面端\n(Tauri v2 · ~/.oioi-codex)"]
    User -.系统浏览器 OAuth2 登录 / Dulupay 付款.-> OIOIWeb["OIOI 统一登录与收银\n(oioiart.com / www.oioiai.net)"]

    App -->|"1. PKCE 登录 + 回环回调\n2. Bearer codex_access 调 /api/codex/*"| Backend["S1: moyan_oioi 后端 (0.10.23)\n(认证 · 托管编排 · Dulupay 订单 · /app/codex)"]
    App -->|"3. 写入 ~/.codex/config.toml & auth.json\n仅持有托管 sk- API Key (provider: oioi-managed)"| CodexCLI["本机 Codex CLI"]
    CodexCLI -->|"4. 模型推理 (/v1/responses)"| NewAPI["S2: api.oioibot.com\n(New API v1.0.0-rc.52 原版)"]

    Backend -->|"管理员 PAT (AES-256-GCM)\n建子账号 / 生成一次性兑换码"| NewAPI
    Backend -->|"子账号 User PAT (AES-256-GCM)\n建换 Key / 切分组 / 兑换加额 / 查余额用量"| NewAPI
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
3. **Dulupay 支付与 API 站原子入账（不碰画布积分）**：
   - 订单以人民币分（`amount_fen`）和美元厘/分（`quota_cents` / `quota_units`）结算，与画布 `points.Amount`（0.01 积分）完全隔离；仅复用主站 Dulupay 商户配置收款，走独立回调 `/api/codex/pay/dulupay/notify` 与回跳页 `/codex/pay/return`。
   - 付款成功后两阶段幂等入账：**Admin PAT `POST /api/redemption/` 生成一次性兑换码并加密存订单 → User PAT `POST /api/user/topup` 原子核销进托管子账号钱包**，避免 `PUT /api/user/` 覆写 `quota` 导致并发丢账。

---

## 三、本仓库代码地图（`moyan_codex`）

### Rust 后端 (`src-tauri/`)
- [src-tauri/src/oioi_account.rs](src-tauri/src/oioi_account.rs)：核心业务实现：
  - 常量：`DEFAULT_OIOI_ORIGIN = "https://oioiart.com"`、`OIOI_CLIENT_ID = "oioi-codex"`、`OIOI_MANAGED_PROVIDER_ID = "oioi-managed"`、本地会话文件 `oioi_session.json`。
  - OAuth2 PKCE + RFC 8252 本地回环服务、令牌自动刷新（`OIOI_SESSION_LOCK` 防并发双刷重放失效）、HTTP 客户端与错误提取。
  - 将受控配置（`base_url`、`model`、`sk-...` API Key）通过既有 `ProviderService` + `SyncProviderParams` 写入 `oioi-codex.db` 并同步 `~/.codex/config.toml` 与 `~/.codex/auth.json`，默认兜底模型 `gpt-6-sol`。
  - 额度包查询、下单、系统浏览器打开 `paymentUrl`（强校验 `https://`）、订单查重与历史订单读取。
  - 新手环境体检（探测 Node.js ≥ 18、npm、`codex` CLI 版本、`~/.codex/config.toml` & `auth.json` 状态）与真实连通性测速（探活 OiOi `/api/health` 及 New API `/v1/models`）。
- [src-tauri/src/commands/oioi_account.rs](src-tauri/src/commands/oioi_account.rs)：导出全部 15 个 `#[tauri::command]`。
- [src-tauri/src/commands/misc.rs](src-tauri/src/commands/misc.rs)：新增 `RuntimeBinaryProbe` 与跨平台 `probe_runtime_binary`（Unix 登录 shell PATH + Homebrew/Volta/fnm/nvm 回退，Windows 走 `effective_path_string` + `run_probe_version_command` 超时保护）。
- [src-tauri/src/commands/mod.rs](src-tauri/src/commands/mod.rs)、[src-tauri/src/lib.rs](src-tauri/src/lib.rs)：模块导出与 `.invoke_handler(...)` 命令注册。
- [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json#L64-L70)：Tauri Updater 配置为 **R2 `latest.json` 优先，GitHub Releases 回退**。

### 前端 React (`src/`)
- [src/lib/api/oioiAccount.ts](src/lib/api/oioiAccount.ts)：全部 TypeScript DTO 类型、`OIOI_ORIGIN_PRESETS`（正式站 `oioiart.com` / 测试站 `www.oioiai.net`）及 `oioiAccountApi` invoke 封装。
- [src/components/oioi/OiOiAccountPanel.tsx](src/components/oioi/OiOiAccountPanel.tsx)：Codex 主界面顶部的 OiOi 生态账号控制卡（登录/登出、同步状态、美元剩余/已用余额、线路分组切换、模型切换、一键重置 Key、打开充值与环境体检弹窗；切换环境预设可在未登录态或切环境时重新登录）。
- [src/components/oioi/OiOiTopUpDialog.tsx](src/components/oioi/OiOiTopUpDialog.tsx)：按量美元额度包选购、Dulupay 下单与每 2.5 秒自动轮询支付/发货状态弹窗。
- [src/components/oioi/OiOiEnvCheckDialog.tsx](src/components/oioi/OiOiEnvCheckDialog.tsx)：新手环境体检弹窗（检测 Node.js / npm / Codex CLI / 本地配置文件并支持一键复制安装或重配置命令、一键测试网关连通性）。
- [src/components/providers/mode/SwitchModePanel.tsx](src/components/providers/mode/SwitchModePanel.tsx) 与 [src/App.tsx](src/App.tsx#L1627-L1668)：`modeAppId === "codex"` 时在路由/供应商面板顶部挂载 `OiOiAccountPanel` 并联动刷新 `["providers", "codex"]`。

### 发版与 R2 分发
- [scripts/sync-release-r2.mjs](scripts/sync-release-r2.mjs)：基于构建产物生成带 SHA-256 的 `downloads.json` 与指向 R2 资产的 `r2-latest.json`，并上传至 `s3://<bucket>/releases/oioi-codex/`（已配置 `AWS_REQUEST_CHECKSUM_CALCULATION=when_required`、`AWS_RESPONSE_CHECKSUM_VALIDATION=when_required`，以及 `R2_ENDPOINT` 尾部斜杠与可选 `/<bucket>` 后缀清理）。
- [.github/workflows/release.yml](.github/workflows/release.yml#L843-L1046)：`publish-release` 绑定 `environment: release`、检出源码与 Node.js 20，在上传 GitHub Releases 后执行 `node scripts/sync-release-r2.mjs --upload`。
- [src/whats-new/0.2.0.json](src/whats-new/0.2.0.json) 与 [CHANGELOG.md](CHANGELOG.md)：`0.2.0` 更新摘要与变更记录。

---

## 四、Tauri Command 与主站 HTTP 接口对照

### 1. 桌面端 Tauri Commands（15 个）

| Command 名 | 前端封装 (`oioiAccountApi`) | 对应后端路径 | 主要职责 |
| --- | --- | --- | --- |
| `oioi_account_get_session` | `getSession()` | 本地读取 | 读取 `~/.oioi-codex/oioi_session.json` 会话概要 |
| `oioi_account_login` | `login(origin?)` | `/oauth/authorize` → `POST /api/codex/auth/exchange` → `GET /api/codex/bootstrap` | 浏览器 PKCE 登录并立即引导写入 `oioi-managed` 到本地 `~/.codex/` |
| `oioi_account_bootstrap` | `bootstrap()` | `GET /api/codex/bootstrap` | 已登录态重新拉取托管实例信息与新 Key 写入本地 Codex 配置 |
| `oioi_account_status` | `status()` | `GET /api/codex/status` | 刷新托管子账号美元余额与当前线路分组选项 |
| `oioi_account_switch_group` | `switchGroup(group)` | `PUT /api/codex/group` | 在服务端切换托管令牌分组并更新可用模型 |
| `oioi_account_set_model` | `setModel(model)` | 本地 DB & TOML 更新 | 更新 `oioi-managed` 当前模型并重写入 `~/.codex/config.toml` |
| `oioi_account_rotate_key` | `rotateKey()` | `POST /api/codex/key/rotate` | 服务端新建并启用新 `sk-` Key（禁用旧 Key），同步写入本地 `auth.json` |
| `oioi_account_logout` | `logout()` | `POST /api/codex/auth/logout` | 吊销服务端 `codex_desktop_sessions` 并删除本地 `oioi_session.json` |
| `oioi_account_list_plans` | `listPlans()` | `GET /api/codex/plans` | 获取可购按量美元额度包与当前环境 Dulupay 可用状态 |
| `oioi_account_create_order` | `createOrder(planId)` | `POST /api/codex/orders` | 创建 `CX...` 订单并返回签名后的 `paymentUrl` |
| `oioi_account_open_payment_url` | `openPaymentUrl(url)` | 本地调用系统浏览器 | 校验 `https://` 后拉起系统浏览器付款 |
| `oioi_account_get_order` | `getOrder(orderNo)` | `GET /api/codex/orders/:orderNo` | 轮询订单支付状态、发货状态与到账后最新余额 |
| `oioi_account_list_orders` | `listOrders()` | `GET /api/codex/orders` | 查询近期 Codex 额度包购买记录 |
| `oioi_account_check_environment` | `checkEnvironment()` | 本地探测 | 体检 Node.js、npm、Codex CLI 与 `~/.codex/` 配置完整性 |
| `oioi_account_test_connectivity` | `testConnectivity()` | OiOi `/api/health` + New API `/v1/models` | 分别测量当前站健康与本地所配托管网关鉴权/模型数量/延迟 |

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

以下方向在初代已预留扩展字段或结构边界，当前**未排期、勿自行开发**：
- New API 原生订阅型套餐接入（数据表与接口已预留 `plan_type` 字段）；
- 客户端内嵌用量明细与分日消费图表（当前主面板仅展示剩余/已用/总美元额度）；
- 卡密兑换 / 新人体验金等活动入口（首期架构已明确暂不开启）；
- `oioi-codex://` 自定义协议在已签名/公证安装包下的深链优先回调优化。
