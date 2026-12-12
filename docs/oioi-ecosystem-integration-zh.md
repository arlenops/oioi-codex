# OiOi-Codex 深度生态接入与开发交接指南

- **核对日期**：2026-12-12
- **仓库**：`/Users/arlen/code/moyan_codex`（远端 `https://github.com/arlenops/oioi-codex.git`）
- **当前版本**：`v0.4.22`（分支 `main`）

本文件面向在 `moyan_codex` 窗口接手开发的工程师与 AI 助手，说明 OiOi-Codex 桌面端与 OIOI 主站、New API 中转站、Dulupay 收银台及 Cloudflare R2 分发之间的架构边界、现有代码、校验方法与发版 SOP。

---

## 一、当前落地与上线状态总览

| 模块 | 所在仓库 / 分支 | 当前版本 / 状态 | 线上与构建状态（2026-12-12 核对） |
| --- | --- | --- | --- |
| **OiOi-Codex 桌面端** | `/Users/arlen/code/moyan_codex` (`main`) | `v0.4.22` | 已完成桌面客户端探测与 R2 镜像下载、12 列 Bento 面板与双进度条/7 天倒计时、内嵌双模式切换与聚合模式隐藏、首页模型配置弹窗与不兼容模型过滤、免代理一键汉化与账号永久买断解锁、内置 `chatgpt-image` 生图 Skill 自动预装/首页快捷开关双重保险与模型切换等能力 |
| **OIOI 主站后端 & 管理后台** | `/Users/arlen/code/moyan_ai-decimal-points` (`codex/moyan`) | 已上线订阅升级与权益解锁接口 | 已上线 New API 原生订阅客户端、防重绑定、升级分组降级纠偏、管理后台绑定 UI，以及「免代理一键汉化」永久买断订单接口（`/api/codex/features/desktop-zh/order`）与工单门户（`/api/codex/portal/*`） |
| **OIOI 独立官网首页** | `/Users/arlen/code/moyan_ai-decimal-points` (`oioi_home`) | `dc4e8473-codex1` | 已发布至 `https://oioibot.com/` |
| **New API 中转站** | 独立产品（`https://api.oioibot.com`，S2） | 原版 `v1.0.0-rc.52` | **零改源码**；通过管理员 PAT（需含 `user:read/write`、`billing:read/write`）+ 托管子账号 User PAT（含 `wallet:read`）编排订阅套餐与分组 |

### 订阅模式切换与端到端实测核对项
1. 确认在 `https://api.oioibot.com` 已完成支付合规条款确认（Compliance Terms）、订阅套餐创建启用，且配置给主站的管理员 PAT 具备 `user:read/write` 与 `billing:read/write` 权限。
2. 在正式站管理后台 `https://oioiart.com/app/codex`（「Codex 托管」）：通过「测试连接」确认 `订阅接口: 就绪`；在「订阅套餐」页签绑定 New API 订阅套餐并设置人民币售价上架（历史按量额度包已全面下线，仅保留历史订单对账）。
3. 客户端端到端闭环链路：OAuth2 PKCE 登录 → 自动创建托管子账号 `cdx_u<userId>` 并同步 `~/.codex/` → 购买订阅套餐 & Dulupay 支付 → 订阅绑定与升级分组自动对齐 → 桌面端展示订阅状态、周限额/总额度与 7 天倒计时 → 通过「模型配置」/内嵌模式栏切换原生官网或接入更多模型 → 一键启动 ChatGPT / Codex 桌面端（支持免代理一键汉化买断与内置 `chatgpt-image` 生图）。

### 近期版本演进速览（`v0.4.3`–`v0.4.21`）

- **`v0.4.3`–`v0.4.10`（基础体验与控制台重构）**：
  - 客户端探测与一键安装/拉起：探测 macOS / Windows 本机 ChatGPT / Codex 桌面端及内置组件（Node.js / Codex CLI 降级为可选项），并通过 R2 镜像流式下载安装包并校验 SHA-256。
  - 锁定固定模式设置、更新状态持久化、移除「重置密钥」、账户头部展示 New API 用户 ID 与 5 分钟静默刷新、12 列 Bento 面板及蓝/绿双进度条 + 7 天重置倒计时。
- **`v0.4.11`（配置校验、单额度视觉与品牌清理）**：
  - 修复固定模式（`Codex镜像版` / `Codex官方版`）下 `~/.codex/config.toml` 含有历史无关表（如其他 `[model_providers.*]` 或 `[mcp_servers.*]`）时误报 `base_url` 锁定的校验缺陷（[codexConfigUtils.ts](src/utils/codexConfigUtils.ts)）。
  - 放大居中无周限额订阅与不限额度卡片并展示剩余百分比胶囊；清理 UI 占位符、导出文件名、诊断日志 `oioi-codex.log`、OAuth 提示与出站 `User-Agent` 中的历史 `cc-switch` 残留。
- **`v0.4.12`–`v0.4.13` & `v0.4.15`（模型配置与连接模式精简）**：
  - 首页「默认模型」升级为「模型配置」弹窗（[OiOiModelConfigDialog.tsx](src/components/oioi/OiOiModelConfigDialog.tsx)），支持拉取上游模型、区分 Codex 默认系列与非 Codex 扩展模型，保存扩展模型时自动切入路由模式（`接入更多模型`）并写入模型目录。
  - 对外彻底隐藏「聚合（`stack`）」模式，启动与面板挂载自动将遗留 `stack` 降级为 `route`；将连接模式切换胶囊内嵌至 [OiOiAccountPanel.tsx](src/components/oioi/OiOiAccountPanel.tsx) 顶部居中区域，并将「直连 / 路由」文案重命名为「原生官网模式 / 接入更多模型」。
- **`v0.4.14` & `v0.4.21`（免代理一键汉化与买断解锁）**：
  - 新增纯运行时 CDP 回环汉化引擎 [codex_desktop_zh.rs](src-tauri/src/codex_desktop_zh.rs)，不改官方桌面端磁盘文件即可在 macOS / Windows 注入 `zh-CN` 与 Statsig i18n 开关。
  - 在 `v0.4.21` 升级为账号级永久买断功能「免代理一键汉化」，提供 [OiOiDesktopZhUnlockDialog.tsx](src/components/oioi/OiOiDesktopZhUnlockDialog.tsx) 下单与 2 秒轮询，并在 `oioi_session.json` 以绑定多因素的 SHA-256 签名持久化授权状态（防本地篡改，支持实时撤权复位）。
- **`v0.4.16`–`v0.4.20`（内置 `chatgpt-image` 生图 Skill 与不兼容模型过滤）**：
  - 内置 `chatgpt-image` Skill（[SKILL.md](src-tauri/builtin-skills/chatgpt-image/SKILL.md) + 零依赖脚本 [chatgpt_image.mjs](src-tauri/builtin-skills/chatgpt-image/scripts/chatgpt_image.mjs) `v1.1.0`），启动时通过 `ensure_builtin_skills_on_startup` 自动安装并静默升级到 Codex，支持在 Skills 页面切换默认 GPT 绘图模型（落盘至 `$CODEX_HOME/oioi-builtin-skills.json`）且不改变 Skill 目录哈希。
  - 本地代理支持 `/images/edits` 二进制安全 `multipart/form-data` 透传并修复独立透传路由的模型重写（[handlers.rs](src-tauri/src/proxy/handlers.rs)）；前端全链路隐藏 `banana` / 非 GPT 生图 / 音视频 / Embedding 等不兼容对话模型，并在 `ModelsPage` 保留 GPT 生图模型只读计费展示。

---

## 二、总体架构与安全/账务隔离设计

```mermaid
flowchart LR
    User["用户"] --> App["OiOi-Codex 桌面端\n(Tauri v2 · ~/.oioi-codex)"]
    User -.系统浏览器 OAuth2 登录 / Dulupay 付款.-> OIOIWeb["OIOI 统一登录与收银\n(oioiart.com / www.oioiai.net)"]

    App -->|"1. PKCE 登录 + 回环回调\n2. Bearer codex_access 调 /api/codex/*"| Backend["S1: moyan_oioi 后端\n(认证 · 托管编排 · Dulupay 订单 · 买断权益 · /app/codex)"]
    App -->|"3. 写入 ~/.codex/config.toml & auth.json\n仅持有托管 sk- API Key (provider: oioi-managed)"| CodexCLI["本机 Codex CLI / Desktop"]
    CodexCLI -->|"4. 模型推理 (/v1/responses) & 绘图 (/v1/images/*)"| NewAPI["S2: api.oioibot.com\n(New API v1.0.0-rc.52 原版)"]

    Backend -->|"管理员 PAT (AES-256-GCM)\n建子账号 / 查订阅套餐 / 绑定订阅"| NewAPI
    Backend -->|"子账号 User PAT (AES-256-GCM)\n建换 Key / 切分组 / 查订阅与余额用量"| NewAPI
    Backend -.加密凭证 / 桌面会话 / 订单 / 买断权益.-> DB[("OIOI SQLite")]
```

### 关键机制速记
1. **同一 OiOi 账号，独立桌面会话（不劫持浏览器 Cookie）**：
   - 客户端在 `127.0.0.1:<随机端口>/callback` 起本地回调（兼容 `oioi-codex://auth/callback`），走 `https://oioiart.com/oauth/authorize`（`client_id=oioi-codex`，强制 S256 PKCE）。
   - 换回的桌面会话保存在 `~/.oioi-codex/oioi_session.json`：`accessToken` 为 2 小时短效 JWT（`TokenUse="codex_access"`，服务端校验拒绝越权调用画布与管理后台接口），`refreshToken` 为 90 天轮换令牌（服务端存 SHA-256 于 `codex_desktop_sessions`）。
   - 主站网页重复登录或登出递增用户 `session_version` 时，**不会把已登录的桌面端踢下线**；用户在 `oioiart.com` 或通过官网桥接过登录态时，桌面端授权可免密秒过。
2. **双层令牌与隔离托管子账号（绝不踩坏个人 New API 账号）**：
   - 首次启用/引导时，主站后端用管理员 PAT 在 New API 新建专属普通子账号 `cdx_u<userId>`（随机 32 位高强度密码），再用该子账号执行一次性登录 + `access_token.generate` 签发持久化最小权限 User PAT 并立刻登出临时会话。
   - 管理员 PAT、子账号密码与 User PAT 全部在服务端 AES-256-GCM 加密存库（`codex_newapi_settings` / `codex_managed_accounts`），**永不下发给桌面端**；客户端顶部原有的「重置密钥」入口与命令已在 `v0.4.10` 移除，避免误操作轮换异常。
3. **Dulupay 支付与 API 站防重绑定订阅（不碰画布积分）**：
   - 订单以人民币分（`amount_fen`）结算，绑定 New API 原生 `SubscriptionPlan`（`newapi_plan_id`、`total_quota_units`、`duration_unit`/`duration_value`、`quota_reset_period`、`upgrade_group` 等，支持周期限额与 `total_amount = 0` 不限额度），与画布 `points.Amount`（0.01 积分）完全隔离；复用主站 Dulupay 商户配置收款，走独立回调 `/api/codex/pay/dulupay/notify` 与回跳页 `/codex/pay/return`。
   - 付款成功后**前置快照防重绑定**：先拉取 `GET /api/subscription/admin/users/:id/subscriptions` 并将既有订阅 ID 列表落盘至 `codex_orders.pre_fulfill_sub_ids_json`（状态 `binding`），再调用 `POST /api/subscription/admin/users/:id/subscriptions` 创建用户订阅；重试或超时恢复时先核对上游是否已产生未被本地其他订单认领的新订阅 ID（`newapi_subscription_id`），绝不盲目重复绑定，并自动将受控 `sk-` Token 对齐至订阅 `upgrade_group`。功能买断订单（`feature_unlock`，如免代理一键汉化）走相同 Dulupay 订单流但无需绑定 New API 订阅。
4. **免代理一键汉化与永久买断防篡改机制**：
   - 纯运行时通过本机 CDP（Chrome DevTools Protocol）与 WebSocket 回环注入（[codex_desktop_zh.rs](src-tauri/src/codex_desktop_zh.rs)），**不修改官方 ChatGPT / Codex 安装包磁盘文件或代码签名**。
   - `oioi_session.json` 中持久化 `desktop_zh_entitlement` 及其签名 `desktop_zh_entitlement_sig`（SHA-256 绑定 `origin`、`user.id`、`refresh_token` 摘要、`paywall_enabled` 与 `unlocked`），在令牌轮换刷新时自动重签；在 `get_desktop_zh_launch`、`set_desktop_zh_launch` 与 `open_desktop_app` 入口严格校验签名与解锁态，一旦账号未解锁、服务端撤销权益、登出或遇 401，立即自动复位本机开关并拦截，抛出 `DESKTOP_ZH_UNLOCK_REQUIRED:` 前缀由前端弹窗引导下单解锁。
5. **连接模式精简与内置生图 Skill 隔离**：
   - 桌面端 UI 仅面向用户暴露 **「原生官网模式」（`direct`）** 与 **「接入更多模型」（`route`）** 两种连接模式；所有历史 `stack`（聚合）模式在应用启动（[lib.rs](src-tauri/src/lib.rs)）及面板挂载（[SwitchModePanel.tsx](src/components/providers/mode/SwitchModePanel.tsx)）阶段自动降级为 `route`（保留路由供应商）。
   - 内置 `chatgpt-image` Skill 随安装包打包并受 `knip.json` 忽略规则保护，启动时通过 `ensure_builtin_skills_on_startup` 自动安装或静默升级至 `$CODEX_HOME/skills/chatgpt-image`，但严格尊重用户手动卸载、关闭 Codex 开关或非托管自定义同名目录；生图默认模型单独写入 `$CODEX_HOME/oioi-builtin-skills.json`，从而可在不改动 Skill 目录哈希（不误触「有更新」）的前提下即时生效，且脚本自动读取 `$CODEX_HOME/config.toml` / `auth.json`，兼容原生直连与本地代理两种模式。

---

## 三、本仓库代码地图（`moyan_codex`）

### Rust 后端 (`src-tauri/`)
- [src-tauri/src/oioi_account.rs](src-tauri/src/oioi_account.rs)：核心业务实现：
  - 常量：`DEFAULT_OIOI_ORIGIN = "https://oioiart.com"`、`OIOI_CLIENT_ID = "oioi-codex"`、`OIOI_MANAGED_PROVIDER_ID = "oioi-managed"`、`OIOI_MANAGED_PROVIDER_NAME = "OiOi Codex"`、`DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX = "DESKTOP_ZH_UNLOCK_REQUIRED:"`、`DESKTOP_APP_NOT_INSTALLED_PREFIX = "DESKTOP_APP_NOT_INSTALLED:"`、`EMAIL_VERIFICATION_REQUIRED_PREFIX = "EMAIL_VERIFICATION_REQUIRED:"`、本地会话文件 `oioi_session.json`。
  - OAuth2 PKCE + RFC 8252 本地回环服务、令牌自动刷新（`OIOI_SESSION_LOCK` 防并发双刷重放失效）、HTTP 客户端与错误提取。
  - 「免代理一键汉化」永久买断权益守卫：签名生成/校验/重签、本地开关拦截与 `create_desktop_zh_order` 下单接口。
  - 受控配置与模型管理：通过 `ProviderService` + `SyncProviderParams` 将 `base_url`、`model`、`sk-...` 写入 `oioi-codex.db` 并同步 `~/.codex/config.toml` / `auth.json`（默认兜底 `gpt-6-sol`）；提供 `fetch_upstream_models` 与 `save_model_config`（支持区分扩展模型并联动切换 `route` / 恢复默认 `direct`，以及代理模式下回退读取 SQLite 上游配置）。
  - 订阅套餐与订单查询、下单、系统浏览器打开 `paymentUrl`（强校验 `https://`）、订单查重与历史订单读取。
  - 新手环境体检（macOS/Windows 探测 ChatGPT / Codex 桌面端安装、版本与内置 Codex 组件；Node.js ≥ 18 与 `codex` CLI 作为可选项展示）、R2 官方安装包镜像查询与流式下载（SHA-256 校验）、一键启动桌面客户端，以及真实连通性测速（探活 OiOi `/api/codex/status` 或 `/api/health` + New API `/v1/models`）。
- [src-tauri/src/codex_desktop_zh.rs](src-tauri/src/codex_desktop_zh.rs)：免代理一键汉化引擎：
  - 纯运行时 CDP 回环 WebSocket 客户端与 Statsig `enable_i18n` / `locale_source`、`localeOverride = "zh-CN"` 运行时 prelude 注入器。
  - 支持 macOS 与 Windows（独立 `.exe` 及 Microsoft Store MSIX 经 `IApplicationActivationManager` 拉起），包含已运行会话复用、后台标签页重注入及需重启主进程时的结构化 `OiOiDesktopLaunchResult` 反馈。
- [src-tauri/src/services/skill/builtin.rs](src-tauri/src/services/skill/builtin.rs) 与 [src-tauri/src/commands/skill.rs](src-tauri/src/commands/skill.rs)：
  - 内置 Skill 目录（当前含 `builtin:chatgpt-image`，版本 `1.1.0`）、启动期自动安装/静默升级 `ensure_builtin_skills_on_startup`、与 `SkillService::compute_dir_hash` 对齐的目录 SHA-256 校验，以及 `get_builtin_skills` / `install_builtin_skill` / `set_builtin_skill_model` 命令（更新 `$CODEX_HOME/oioi-builtin-skills.json`）。
- [src-tauri/builtin-skills/chatgpt-image/SKILL.md](src-tauri/builtin-skills/chatgpt-image/SKILL.md) 与 [src-tauri/builtin-skills/chatgpt-image/scripts/chatgpt_image.mjs](src-tauri/builtin-skills/chatgpt-image/scripts/chatgpt_image.mjs)：
  - 零依赖 Node.js 18+ OpenAI Images API 客户端（支持 `/v1/images/generations` 与 `/v1/images/edits`、多图/遮罩、模型解析优先级 `--model > OIOI_IMAGE_MODEL > $CODEX_HOME/oioi-builtin-skills.json > chatgpt-image` 与密钥脱敏）。
- [src-tauri/src/proxy/handlers.rs](src-tauri/src/proxy/handlers.rs)、[src-tauri/src/proxy/forwarder.rs](src-tauri/src/proxy/forwarder.rs) 与 [src-tauri/src/proxy/forwarder/request_body.rs](src-tauri/src/proxy/forwarder/request_body.rs)：
  - 本地代理支持 `/images/edits` 二进制安全 `multipart/form-data` 透传，并修复 `handle_codex_standalone_passthrough` 在 `resolve_stack_target` 改写 `body["model"]` 之后再构建 `ForwardBody`，确保「接入更多模型」模式下对话与生图/改图均正常路由。
- [src-tauri/src/commands/oioi_account.rs](src-tauri/src/commands/oioi_account.rs)：导出全部 **26 个**账号与生态 `#[tauri::command]`（已于 `v0.4.10` 移除 `oioi_account_rotate_key`）。
- [src-tauri/src/settings.rs](src-tauri/src/settings.rs)、[src-tauri/src/commands/settings.rs](src-tauri/src/commands/settings.rs) 与 [src-tauri/src/app_update.rs](src-tauri/src/app_update.rs)：本机 `codex_desktop_zh_launch` / `codexDesktopZhLaunch` 配置与全应用共享 `app-update-installing` 安装进度同步。
- [src-tauri/src/commands/misc.rs](src-tauri/src/commands/misc.rs)：`RuntimeBinaryProbe` 与跨平台 `probe_runtime_binary`（Unix 登录 shell PATH + Homebrew/Volta/fnm/nvm 回退，Windows 走 `effective_path_string` + `run_probe_version_command` 超时保护）。
- [src-tauri/src/commands/mod.rs](src-tauri/src/commands/mod.rs)、[src-tauri/src/lib.rs](src-tauri/src/lib.rs)：模块导出与 `.invoke_handler(...)` 注册、诊断日志固定输出 `oioi-codex.log`、启动自动安装内置 Skill 与 `stack -> route` 模式兜底降级。
- [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json#L64-L70)：Tauri Updater 配置为 **R2 `latest.json` 优先，GitHub Releases 回退**。

### 前端 React (`src/`)
- [src/lib/api/oioiAccount.ts](src/lib/api/oioiAccount.ts)：全部 TypeScript DTO 类型、`OIOI_ORIGIN_PRESETS`（正式站 `oioiart.com` / 测试站 `www.oioiai.net`）及 `oioiAccountApi` invoke 封装。
- [src/components/oioi/OiOiAccountPanel.tsx](src/components/oioi/OiOiAccountPanel.tsx)：Codex 主界面顶部的 OiOi 生态 12 列 Bento 账号控制台：
  - 登录/登出、头部内嵌「原生官网模式 / 接入更多模型」双模式切换胶囊、复制 New API 用户 ID、5 分钟静默自动刷新。
  - 多套餐切换 Tab、蓝/绿双进度条与 7 天重置倒计时（无周限额/不限额度态自动撑满居中并放大主指标 + 剩余百分比胶囊）。
  - 「运行配置」卡中的「模型配置」入口（替代旧版下拉选择器）与「启动 Codex 客户端」卡上的「免代理一键汉化」开关 / `¥<price>解锁` 买断入口、同排右侧「开启绘图能力」双重保险开关（自动补装/启用 `chatgpt-image` 并联动 Skills 页面缓存）、环境体检及「立即开始」启动按钮（已移除「重置密钥」）。
- [src/components/oioi/OiOiModelConfigDialog.tsx](src/components/oioi/OiOiModelConfigDialog.tsx) 与 [src/components/oioi/modelConfigUtils.ts](src/components/oioi/modelConfigUtils.ts)：
  - 首页「模型配置」弹窗及纯工具函数：`isCodexSeriesModel`、`requiresRoutingForSelection`、`isUnsupportedCodexModel`、`isGptImageModel`、`isHiddenOiOiModel`。
  - 过滤 `banana` / 非 GPT 生图 / 音视频 / Embedding 等不兼容对话模型，自动补全元数据，并在选择扩展模型时自动同步至「接入更多模型」路由（或一键恢复默认并退回原生官网模式）。
- [src/components/oioi/OiOiDesktopZhUnlockDialog.tsx](src/components/oioi/OiOiDesktopZhUnlockDialog.tsx) 与 [src/components/oioi/desktopLaunchFeedback.ts](src/components/oioi/desktopLaunchFeedback.ts)：
  - 「免代理一键汉化」永久买断弹窗（发起订单、拉起收银台、2 秒轮询激活、超时手动确认与解锁后自动开启汉化）及桌面客户端重启提示辅助逻辑。
- [src/components/skills/BuiltinSkillsSection.tsx](src/components/skills/BuiltinSkillsSection.tsx) 与 [src/components/skills/UnifiedSkillsPanel.tsx](src/components/skills/UnifiedSkillsPanel.tsx)：
  - 展示客户端内置 Skill 卡片（安装/启用/更新徽标）与 `chatgpt-image` 默认模型选择器（懒加载中转站 GPT/OpenAI 生图模型列表 + 预设 + 自定义模型输入 + 一键重置）。
- [src/components/oioi/OiOiTopUpDialog.tsx](src/components/oioi/OiOiTopUpDialog.tsx)：订阅套餐选购（周期/重置规则/升级分组/限购提示/一键跳转开票工单）、Dulupay 下单、每 2 秒自动轮询支付/绑定状态与历史订阅记录弹窗（兼容 `feature_unlock` 买断记录展示，避免显示 `$0.00`）。
- [src/components/oioi/TicketsPage.tsx](src/components/oioi/TicketsPage.tsx)：原生工单与站内信页面（复用主站 `/api/codex/portal/*` 接口，与官网 `oioibot.com` 及 `/app/portal` 后台实时互通，支持未读红点同步、邮箱认证跳转提醒与对公/开票申请预设分类）。
- [src/components/oioi/subscriptionFormat.ts](src/components/oioi/subscriptionFormat.ts)：订阅周期、重置频率、到期剩余天数、7 天周重置实时倒计时（`formatWeeklyResetCountdown`）、`resolveSubscriptionQuota`、`resolvePlanQuotaDisplay` 与短 USD 额度格式化纯函数模块。
- [src/components/oioi/OiOiEnvCheckDialog.tsx](src/components/oioi/OiOiEnvCheckDialog.tsx)：新手环境体检弹窗（macOS/Windows 检测 ChatGPT / Codex 桌面端及内置组件，R2 镜像进度下载与安装引导，检测 `~/.codex/` 托管配置并支持一键打开 ChatGPT 桌面端或测试网关连通性）。
- [src/components/models/ModelsPage.tsx](src/components/models/ModelsPage.tsx)：模型定价总览（过滤 `isHiddenOiOiModel` 隐藏模型；保留 `isGptImageModel` GPT 生图模型作只读计费查看）。
- [src/components/providers/mode/SwitchModePanel.tsx](src/components/providers/mode/SwitchModePanel.tsx)、[src/components/providers/mode/ModeTabs.tsx](src/components/providers/mode/ModeTabs.tsx) 与 [src/App.tsx](src/App.tsx)：`modeAppId === "codex"` 时挂载 `OiOiAccountPanel`、隐藏聚合模式选项并兼容自动降级 `stack -> route`、联动刷新 `["providers", "codex"]` 与 `["skills", ...]` 查询缓存。
- [src/utils/codexConfigUtils.ts](src/utils/codexConfigUtils.ts)：`hasCodexLockedBaseUrlChanged` 在固定模式下基于初始编辑快照放行既有无关表（如遗留 `[model_providers.*]`、`[mcp_servers.*]`）原样地址，同时严格拦截改址、加址与 `model_provider` 重定向。

### 发版、R2 分发与工程配置
- [scripts/sync-release-r2.mjs](scripts/sync-release-r2.mjs)：基于构建产物生成带 SHA-256 的 `downloads.json` 与指向 R2 资产的 `r2-latest.json`，并上传至 `s3://<bucket>/releases/oioi-codex/`（已配置 `AWS_REQUEST_CHECKSUM_CALCULATION=when_required`、`AWS_RESPONSE_CHECKSUM_VALIDATION=when_required`，以及 `R2_ENDPOINT` 尾部斜杠与可选 `/<bucket>` 后缀清理）。
- [scripts/sync-chatgpt-r2.mjs](scripts/sync-chatgpt-r2.mjs) 与 [.github/workflows/sync-chatgpt-r2.yml](.github/workflows/sync-chatgpt-r2.yml)：每日定时及手动触发同步 OpenAI 官方 ChatGPT 桌面端安装包（`macos-arm64` `.dmg`、`windows-x64` / `windows-arm64` `.msix`），校验包头魔数、`AppxManifest.xml` 与 `SHA-256` 后上传至 `s3://<bucket>/releases/chatgpt-desktop/` 并更新 `manifest.json`。
- [.github/workflows/release.yml](.github/workflows/release.yml#L843-L1046)：`publish-release` 绑定 `environment: release`、检出源码与 Node.js 20，在上传 GitHub Releases 后执行 `node scripts/sync-release-r2.mjs --upload`。
- [src/whats-new/0.4.22.json](src/whats-new/0.4.22.json)（各版本对应 `src/whats-new/<版本>.json`）与 [CHANGELOG.md](CHANGELOG.md)：版本更新摘要与变更记录（已于 `v0.4.15` 移除更新摘要弹窗里每版的 GitHub Releases 外链按钮）。
- [knip.json](knip.json)：已将 `src-tauri/builtin-skills/**` 加入 `ignore`，避免内置 Node.js Skill 脚本误报为前端未使用文件。

---

## 四、Tauri Command 与主站 HTTP 接口对照

### 1. 桌面端 OiOi 生态 Tauri Commands（26 个）

| Command 名 | 前端封装 (`oioiAccountApi`) | 对应后端路径 / 机制 | 主要职责 |
| --- | --- | --- | --- |
| `oioi_account_get_session` | `getSession()` | 本地读取 | 读取 `~/.oioi-codex/oioi_session.json` 会话概要 |
| `oioi_account_login` | `login(origin?)` | `/oauth/authorize` → `POST /api/codex/auth/exchange` → `GET /api/codex/bootstrap` | 浏览器 PKCE 登录并立即引导写入 `oioi-managed` 到本地 `~/.codex/` |
| `oioi_account_bootstrap` | `bootstrap()` | `GET /api/codex/bootstrap` | 已登录态重新拉取托管实例信息、权益与 Key 写入本地 Codex 配置 |
| `oioi_account_status` | `status()` | `GET /api/codex/status` | 刷新托管子账号当前订阅状态（`subscription`）、权益、钱包余额与线路分组选项 |
| `oioi_account_switch_group` | `switchGroup(group)` | `PUT /api/codex/group` | 在服务端切换托管令牌分组并更新可用模型 |
| `oioi_account_set_model` | `setModel(model)` | 本地 DB & TOML 更新 | 更新 `oioi-managed` 当前模型并重写入 `~/.codex/config.toml` |
| `oioi_account_fetch_models` | `fetchModels()` | 托管网关 `/v1/models` | 拉取当前托管网关可用模型列表（支持代理接管时回退 SQLite 真实上游凭证） |
| `oioi_account_save_model_config` | `saveModelConfig(request)` | 本地 DB + 模式控制器 | 保存默认模型与扩展模型目录，并按需自动切换/退出「接入更多模型」路由模式 |
| `oioi_account_logout` | `logout()` | `POST /api/codex/auth/logout` | 吊销服务端 `codex_desktop_sessions` 并删除本地 `oioi_session.json` |
| `oioi_account_list_plans` | `listPlans()` | `GET /api/codex/plans` | 获取已上架且上游启用的订阅套餐列表及当前环境 Dulupay 可用状态 |
| `oioi_account_create_order` | `createOrder(planId)` | `POST /api/codex/orders` | 预检限购与上游启用状态后创建 `CX...` 订单并返回签名 `paymentUrl` |
| `oioi_account_create_desktop_zh_order` | `createDesktopZhOrder()` | `POST /api/codex/features/desktop-zh/order` | 创建或复用「免代理一键汉化」永久买断订单并拉起系统浏览器付款 |
| `oioi_account_open_payment_url` | `openPaymentUrl(url)` | 本地调用系统浏览器 | 校验 `https://` 后拉起系统浏览器付款 |
| `oioi_account_get_order` | `getOrder(orderNo)` | `GET /api/codex/orders/:orderNo` | 轮询订单支付状态、订阅/买断权益激活结果、最新 `subscription` 与余额 |
| `oioi_account_list_orders` | `listOrders()` | `GET /api/codex/orders` | 查询近期 Codex 订单记录（含订阅、`feature_unlock` 与历史按量包订单） |
| `oioi_account_check_environment` | `checkEnvironment()` | 本地探测 | 体检 ChatGPT / Codex 桌面端（及内置组件）、可选 Node.js/CLI 与 `~/.codex/` 配置完整性 |
| `oioi_account_open_desktop_app` | `openDesktopApp(options?)` | 本地启动客户端 + 可选 CDP 注入 | 探测白名单后拉起桌面端；支持 `{ forceRestart }` 与买断校验后的免代理汉化注入，返回 `OiOiDesktopLaunchResult` |
| `oioi_account_get_desktop_zh_launch` | `getDesktopZhLaunch()` | 本地读取 + 买断签名校验 | 读取当前设备「免代理一键汉化」开关状态（未解锁或签名校验失败返回 `false`） |
| `oioi_account_set_desktop_zh_launch` | `setDesktopZhLaunch(enabled)` | 本地设置 + 买断签名守卫 | 开启/关闭「免代理一键汉化」（未解锁时拒开并抛 `DESKTOP_ZH_UNLOCK_REQUIRED:`） |
| `oioi_account_get_desktop_installer_info` | `getDesktopInstallerInfo()` | R2 `releases/chatgpt-desktop/manifest.json` | 查询当前 OS/架构在 R2 上的 ChatGPT 桌面端高速镜像信息（版本/大小/SHA-256），失败回退官方下载页 |
| `oioi_account_download_desktop_installer` | `downloadDesktopInstaller()` | 流式下载 R2 镜像 | 流式下载安装包至下载目录并推送进度事件，校验大小与 `SHA-256` 后自动打开安装包 |
| `oioi_account_test_connectivity` | `testConnectivity()` | OiOi (`/api/codex/status` 或 `/api/health`) + New API `/v1/models` | 测量当前 OiOi 生态接口健康度与托管网关鉴权/模型数量/延迟 |
| `oioi_account_list_model_pricing` | `listModelPricing()` | `https://api.oioibot.com/api/pricing` | 拉取当前网关可见模型计费表、供应商标签与分组倍率并标注默认模型 |
| `oioi_account_get_portal_inbox` | `getPortalInbox()` | `GET /api/codex/portal/inbox` | 读取当前账号近 50 条历史工单、有效站内信、未读计数及邮箱认证状态 |
| `oioi_account_create_ticket` | `createTicket(category, content)` | `POST /api/codex/portal/tickets` | 校验板块与 5–2000 字内容及已认证邮箱后提交工单（与官网工单共库） |
| `oioi_account_mark_portal_inbox_read` | `markPortalInboxRead()` | `POST /api/codex/portal/inbox/read` | 批量将未读工单回复与站内信标为已读并刷新未读计数 |

### 2. 内置 Skill 相关 Tauri Commands（3 个，位于 [commands/skill.rs](src-tauri/src/commands/skill.rs)）

| Command 名 | 前端封装 (`skills.ts`) | 主要职责 |
| --- | --- | --- |
| `get_builtin_skills` | `getBuiltin()` | 列出内置 Skill 目录（如 `builtin:chatgpt-image`）、安装状态、更新可用标志与当前模型 |
| `install_builtin_skill` | `installBuiltin(id, currentApp)` | 一键安装或升级内置 Skill 并启用到目标应用 |
| `set_builtin_skill_model` | `setBuiltinModel(id, model)` | 持久化内置 Skill 默认生图模型并同步至 `$CODEX_HOME/oioi-builtin-skills.json` |

### 3. 主仓库服务端对照索引（跨仓排障参考）
主仓库路径统一在 `/Users/arlen/code/moyan_ai-decimal-points`（本窗口仅作对照阅读，修改需另行授权）：
- New API 原版客户端与模型：`moyan_oioi/backend/internal/codexnewapi/client.go`、`moyan_oioi/backend/internal/models/codex.go`
- 服务端 HTTP 接口：`codex_auth.go`（登录换证/刷新/登出）、`codex.go`（托管引导/余额/切分组）、`codex_admin.go`（后台配置/连接诊断/子账号修复/启禁用/赠额/踢线）、`codex_pay.go`（下单/Dulupay 回调与回跳/订阅绑定与买断发货）、`codex_pay_admin.go`（套餐 CRUD/订单与重试发货）、`server.go`、`sso.go`、`oidc.go`、`email_alerts.go`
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

# 1. 前端类型、构建与关键契约 / 核心组件测试
pnpm typecheck
pnpm build:renderer
pnpm vitest run \
  tests/config/whatsNewEntries.test.ts \
  tests/config/readmeParity.test.ts \
  tests/lib/registeredCommands.test.ts \
  tests/components/OiOiAccountPanel.test.tsx \
  tests/components/OiOiDesktopZhUnlockDialog.test.tsx \
  tests/components/OiOiModelConfigDialog.test.tsx \
  tests/components/modelConfigUtils.test.ts \
  tests/components/UnifiedSkillsPanel.test.tsx \
  tests/components/models/ModelsPage.test.tsx \
  tests/scripts/chatgptImageSkill.test.ts

# 2. 仅格式化本次改动的前端文件（勿运行全仓 pnpm format）
npx prettier --write <你改动的文件...>

# 3. Rust 格式、跨平台 Clippy 与核心单测
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib oioi_account
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::misc::tests

# 4. 空白字符检查
git diff --check
```

> **备注**：仓库内 `knip` 当前存在既有未使用导出/文件提醒（如 `scripts/generate-download-manifest.mjs`、`scripts/rewrite-updater-manifest.mjs`、`src/config/oioiPreset.ts` 中的 `isOiOiApiHost` 等），`src-tauri/builtin-skills/**` 已加入 [knip.json](knip.json) 忽略列表；改动前可用 `pnpm knip` 核对是否由本次提交新增。

### 发版 SOP（仅在用户明确要求发布时推送）
1. 在 [package.json](package.json)、[src-tauri/tauri.conf.json](src-tauri/tauri.conf.json)、[src-tauri/Cargo.toml](src-tauri/Cargo.toml) 升级版本号，运行 `cargo check --manifest-path src-tauri/Cargo.toml` 同步 [src-tauri/Cargo.lock](src-tauri/Cargo.lock)。
2. 在 [CHANGELOG.md](CHANGELOG.md) 顶部补充新版本条目，并新增 `src/whats-new/<版本>.json`（`zh` ≤ 40 字、`en` ≤ 100 字，最多 4 条），通过 `pnpm vitest run tests/config/whatsNewEntries.test.ts`。
3. 提交到 `main`（例如 `chore(release): release v<版本>`）。
4. 在用户明确授权后推送主分支与新标签（显式推送标签名，不要使用 `git push --tags`）：
   ```bash
   git push origin main
   git tag v<版本>
   git push origin v<版本>
   ```
5. 在 `https://github.com/arlenops/oioi-codex/actions` 检查审批、全平台构建及 `Sync release assets & manifests to Cloudflare R2` 是否成功；随后可核对 `https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-codex/downloads.json` 与 `latest.json`。

---

## 六、后续可选演进方向（未排期待定，需用户需求后再实施）

以下方向**未排期、勿自行开发**：
- 客户端内嵌订阅周期消耗与分日调用趋势图表；
- 卡密兑换 / 新人体验订阅等活动入口（当前架构已明确暂不开启）；
- `oioi-codex://` 自定义协议在已签名/公证安装包下的深链优先回调优化。
