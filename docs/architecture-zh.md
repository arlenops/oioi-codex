# OiOi-Codex / OiOi-GPT 桌面端架构总览

- **适用版本**：`v0.4.64`（分支 `main`，核对日期 `2026-12-30`）
- **面向对象**：项目组长、桌面端开发者、跨仓联调工程师与 AI 助手
- **定位说明**：本文聚焦 **OiOi 桌面端仓库自身的框架结构、模块分层、裁剪边界与核心子系统**。涉及主站后端 HTTP 契约、41 个 `oioi_account_*` 命令对照及 New API 联动机制，请参阅 [OiOi 生态接入与跨仓契约](oioi-ecosystem-integration-zh.md)。

---

## 一、产品定位与核心技术栈

本项目基于 [CC Switch](https://github.com/farion1231/cc-switch) (MIT) 深度裁剪改造，**仅管理 Codex**，面向终端用户提供：统一账号登录、托管配置同步、订阅/拼团/卡密核销、客户端内扫码支付、模型广场与品牌化快速切模型、API 接入页、免代理一键汉化、内置绘图 Skill 与原生 MCP、工单/站内信/邀请返利、环境体检及自动更新。

| 层级 | 核心技术与版本（取自 [package.json](../package.json) / [Cargo.toml](../src-tauri/Cargo.toml)） |
| --- | --- |
| **桌面壳与跨平台运行时** | Tauri `2.8.2`（`tray-icon`、`protocol-asset`、`image-png`、`macos-private-api`）、Rust Edition `2021`（MSRV `1.85.0`） |
| **前端框架与构建** | React `18.2`、TypeScript `5.3`、Vite `7.3`、Tailwind CSS `3.4` + `tailwindcss-animate` |
| **UI 与交互组件** | Radix UI（Dialog / Popover / Select / DropdownMenu / Switch / Tooltip 等）、`lucide-react`、`framer-motion` `12`、`cmdk`、`sonner`、`qrcode`、`recharts` `3.5`、CodeMirror `6` |
| **状态管理与国际化** | TanStack Query `5.90`、`react-hook-form` + `zod` `4`、`i18next` `26` + `react-i18next` `16`（中/英双语）、`smol-toml` / `yaml` |
| **Rust 异步与网络代理** | `tokio` `1`、`axum` `0.7`、`hyper` `1.0`、`reqwest` `0.12`（`rustls-tls`、`stream`、`socks`）、`rmcp` `0.8.5` |
| **本地存储与安全** | `rusqlite` `0.31`（`bundled` SQLite，当前 `SCHEMA_VERSION = 29`）、`toml_edit` `0.22`、`sha2` / `hmac` / `subtle`（常量时间比较与多因素签名）、`rquickjs` `0.8` |
| **Tauri 插件** | `updater`、`deep-link`、`single-instance`、`window-state`、`store`、`dialog`、`opener`、`process`、`log` |
| **测试体系** | Vitest `2.0` + Testing Library + jsdom + MSW `2.11`（前端）；Rust `cargo test --lib`（后端） |

---

## 二、分层架构全景

```mermaid
flowchart TB
    subgraph UI["前端渲染层 (React 18 · Vite 7)"]
        Gate["登录门禁\nOiOiAuthGateScreen"]
        Shell["主壳与 11 项顶部导航\nApp.tsx · TopNavHeader"]
        Home["首页 Bento 启动台\nOiOiAccountPanel"]
        Pages["功能页\nModels · API · MCP · Skills · Prompts\nSessions · Usage · Tickets · Settings · Update"]
        TrayUI["托盘轻量面板\ntray-panel"]
    end

    subgraph IPC["Tauri v2 IPC 与多窗口桥接"]
        Cmds["约 405 个注册 Command\n含 41 个 oioi_account_* 与 2 个内置 Skill"]
        Events["事件总线\n安装包下载进度 · 迁移完成 · 更新状态"]
        SubWin["受控子窗口\noioi-oauth-login · oioi-payment-checkout"]
    end

    subgraph Core["Rust 核心业务层 (src-tauri/src)"]
        OiOi["oioi_account.rs\nPKCE / 会话 / 托管 / 支付 / 拼团 / 卡密 / 体检"]
        ZhEng["codex_desktop_zh.rs\nCDP 回环运行时汉化引擎"]
        ImgMCP["mcp_image_server.rs\n--mcp-chatgpt-image 原生 stdio MCP"]
        Mode["mode/ & proxy/\n模式控制器 · Axum+Hyper 本地代理"]
        Svc["services/\nprovider · mcp · skill/builtin · prompt · usage"]
        DB["database/ (SQLite v29)\n17 张表 · 迁移前自动备份"]
        MacUI["macos_tray_window.rs\nmacOS 26 标题栏与红绿灯同步修正"]
    end

    subgraph Local["本机环境边界"]
        AppData["~/.oioi-codex/\noioi-codex.db · oioi_session.json"]
        CodexHome["~/.codex/\nconfig.toml · auth.json · skills/"]
        GPTApp["本机 ChatGPT / Codex 桌面端"]
    end

    subgraph Ext["外部公共服务（无管理员凭据）"]
        Control["OiOi 控制面\noioiart.com / www.oioiai.net\n/oauth/* · /api/codex/*"]
        Data["New API 数据面\napi.oioibot.com\n/v1/* · /api/pricing"]
        R2["Cloudflare R2 发布桶\noioi-codex / oioi-gpt / chatgpt-desktop"]
    end

    Gate --> Cmds
    Shell --> Home
    Shell --> Pages
    Home --> Cmds
    Pages --> Cmds
    TrayUI --> Cmds
    Cmds --> OiOi
    Cmds --> ZhEng
    Cmds --> Mode
    Cmds --> Svc
    OiOi --> SubWin
    OiOi --> Events
    OiOi --> DB
    Mode --> DB
    Svc --> DB
    OiOi --> AppData
    OiOi --> CodexHome
    ZhEng --> GPTApp
    ImgMCP --> CodexHome
    OiOi -->|"控制面 Bearer codex_access"| Control
    ImgMCP -->|"受控 sk- API Key"| Data
    Mode -->|"本地代理转发"| Data
    OiOi -->|"镜像下载 / 自动更新 / 定价"| R2
    OiOi -->|"只读定价 / 连通性自检"| Data
```

---

## 三、代码目录与 CC Switch 裁剪边界（Zone A / B / C）

接手评审时，最容易困惑的问题是「为什么仓库里还能看到 `claude_*`、`gemini_*`、`openclaw_*`、`hermes_*` 等文件？」。为便于维护和避免无谓的侵入式重构，本仓库明确划分为三个区域：

| 区域 | 代表路径 | 当前状态与维护策略 |
| --- | --- | --- |
| **Zone A：OiOi 自研核心（高频演进）** | • Rust：[oioi_account.rs](../src-tauri/src/oioi_account.rs)、[commands/oioi_account.rs](../src-tauri/src/commands/oioi_account.rs)、[codex_desktop_zh.rs](../src-tauri/src/codex_desktop_zh.rs)、[edition.rs](../src-tauri/src/edition.rs)、[mcp_image_server.rs](../src-tauri/src/mcp_image_server.rs)、[macos_tray_window.rs](../src-tauri/src/macos_tray_window.rs)、[services/skill/builtin.rs](../src-tauri/src/services/skill/builtin.rs)、[builtin-skills/chatgpt-image/](../src-tauri/builtin-skills/chatgpt-image)<br>• 前端：`src/components/oioi/*`（35+ 组件/工具）、`src/components/models/*`、[oioiAccount.ts](../src/lib/api/oioiAccount.ts)、[edition.ts](../src/config/edition.ts)、[oioiAnnouncement.ts](../src/lib/oioiAnnouncement.ts)、[oioiSubscriptionCelebration.ts](../src/lib/oioiSubscriptionCelebration.ts)、[oioiGroupCelebration.ts](../src/lib/oioiGroupCelebration.ts)<br>• 脚本：`scripts/run-edition-renderer.mjs`、`scripts/sync-release-r2.mjs`、`scripts/sync-chatgpt-r2.mjs`、`scripts/prepare-windows-vcruntime.ps1` | 业务主战场；任何新需求优先落在此层 |
| **Zone B：复用的 CC Switch 内核（服务 Codex）** | • Rust：`database/`（Schema v29）、[codex_config.rs](../src-tauri/src/codex_config.rs)、`mode/`、`proxy/`、`services/{provider,mcp,skill,prompt,proxy,usage_*,session_usage*,env_*,s3*,webdav*}`、`session_manager/`、`tray*.rs`、`deeplink/`<br>• 前端：`src/components/{providers,mcp,skills,prompts,sessions,usage,settings,shell}/*`、[codexConfigUtils.ts](../src/utils/codexConfigUtils.ts) | 仅对 Codex 生效；改动需注意兼容既有单测与迁移逻辑 |
| **Zone C：保留的上游多应用代码（界面隐藏）** | `claude_*`、`gemini_*`、`openclaw_*`、`hermes_*`、`pi_*`、`opencode_*`、`agy_*`、`kimi_*`、`copilot_*`、`dsh_*`、`zcode_*`、`mcode_*`、`omp_*` 及对应前端表单/Hook | 为维持 SQLite Schema、类型契约和上游核心单测稳定而**有意保留但不对用户开放**；由 [navigation.ts](../src/lib/navigation.ts)（`HIDDEN_VIEWS = ["auth", "plugins", "apps"]`）与 Codex-only 入口隔离。**严禁**将这些入口重新暴露到 UI |

---

## 四、双版本同源编译架构（`OiOi-Codex` / `OiOi-GPT`）

仓库通过**编译期 Feature + 环境变量 + Tauri 配置叠加**实现单分支（`main`）同时产出两个桌面客户端：

| 维度 | 官方版（默认编译） | 代理推广版（Agent Edition） |
| --- | --- | --- |
| **编译开关** | 无额外 feature / 默认构建 | `--features agent-edition` + `VITE_APP_EDITION=agent` |
| **配置覆盖** | [tauri.conf.json](../src-tauri/tauri.conf.json) | 叠加 [tauri.agent.conf.json](../src-tauri/tauri.agent.conf.json) |
| **产品名 / Bundle ID** | `OiOi-Codex` / `com.oioibot.codex` | `OiOi-GPT` / `com.oioibot.gpt` |
| **Deep-Link Scheme** | `oioi-codex` | `oioi-gpt` |
| **代码入口常量** | [edition.rs](../src-tauri/src/edition.rs)（`IS_AGENT_EDITION = false`）、[edition.ts](../src/config/edition.ts) | [edition.rs](../src-tauri/src/edition.rs)（`IS_AGENT_EDITION = true`）、[edition.ts](../src/config/edition.ts) |
| **品牌动态替换** | 保留 `OiOi-Codex` | `apply_brand_name` / `applyEditionBrand` 仅替换展示品牌为 `OiOi-GPT`，保留 `~/.oioi-codex` 等路径 |
| **渲染构建脚本** | `pnpm build:renderer` | `pnpm build:renderer:agent`（调用 [run-edition-renderer.mjs](../scripts/run-edition-renderer.mjs)） |
| **OAuth 与付费差异** | 标准 `/oauth/authorize`；套餐订阅 + 客户端内扫码 + 两人 9 折拼团 | 附加 `?channel=agent` 全程隐藏官网与售价；仅开放**卡密激活码核销**（`OiOiRedeemDialog`）；免代理汉化买断保持直付主站 |
| **自动更新与 R2 前缀** | `releases/oioi-codex/`（R2 优先，GitHub Releases 回退） | `releases/oioi-gpt/`（含独立静态下载页 `index.html`） |

---

## 五、前端架构（`src/`）

### 5.1 应用壳与导航模型
- 入口文件：[App.tsx](../src/App.tsx) 与 [TopNavHeader.tsx](../src/components/shell/TopNavHeader.tsx)，导航状态定义于 [navigation.ts](../src/lib/navigation.ts)。
- **未登录门禁**：未持有有效 OiOi 会话时，由 [OiOiAuthGateScreen.tsx](../src/components/oioi/OiOiAuthGateScreen.tsx) 承接登录与引导（支持取消/重新打开内嵌登录窗）。
- **11 个可见顶部导航页**：
  1. `providers`（开始）：挂载首页 12 列 Bento 启动台 [OiOiAccountPanel.tsx](../src/components/oioi/OiOiAccountPanel.tsx) 及折叠式模式/供应商管理；
  2. `models`（模型）：[ModelsPage.tsx](../src/components/models/ModelsPage.tsx) 模型定价总览与厂商筛选；
  3. `api`（API）：[ApiAccessPage.tsx](../src/components/oioi/ApiAccessPage.tsx) 暴露当前 `oioi-managed` Key 与 Base URL（经 5s 合规确认），提供 6 个常用端点与 8 种代码/协议示例；
  4. `mcp`（MCP）、`skills`（Skills，含内置 `chatgpt-image` 卡片）、`prompts`（提示词）、`sessions`（会话）、`usage`（用量统计）；
  5. `tickets`（工单）：[TicketsPage.tsx](../src/components/oioi/TicketsPage.tsx) 对接主站工单与站内信（含未读红点）；
  6. `settings`（设置）、`update`（更新）。
- **隐藏视图**：`HIDDEN_VIEWS = ["auth", "plugins", "apps"]`，`parseView()` 会将遗留或受限视图重定向回 `providers`。
- **全局提示与弹窗挂载**：`OiOiAnnouncementNotice`（站内信公告与拼团定向弹窗）、`CodexRestartReminderDialog`（配置/模式/汉化变更后统一重启提醒，含「立即重启」）、`WhatsNewNotice`（随包更新摘要）、`AutoUpdatePrompt`、`DeepLinkImportDialog`。

### 5.2 OiOi 核心组件分组（`src/components/oioi/`）

| 领域 | 核心组件 / 工具模块 | 职责 |
| --- | --- | --- |
| **账号门禁与首页启动台** | `OiOiAuthGateScreen.tsx`、`OiOiAccountPanel.tsx`、`OiOiHeroLaunchButton.tsx`、`CodexInlineSessionsPanel.tsx` | PKCE 登录、12 列 Bento 面板、Codex/WorkBuddy 占位模式切换、启动 GPT 客户端与会话内嵌预览 |
| **额度水位与多套餐** | `OiOiQuotaWaterLayer.tsx`、`OiOiPlanTabsRail.tsx`、`OiOiLowBalanceDialog.tsx`、`subscriptionFormat.ts` | 液体波浪/气泡水位动画、低余额变红叠包提示、多套餐折叠导轨与「已耗尽/失效过期」常驻抽屉 |
| **支付、拼团与卡密** | `OiOiTopUpDialog.tsx`、`OiOiInAppCheckoutPanel.tsx`、`OiOiQrCode.tsx`、`OiOiGroupBuyRulesConfirmDialog.tsx`、`OiOiGroupBuyInviteDialog.tsx`、`OiOiGroupBuyJoinDialog.tsx`、`OiOiGroupBuyAvatarPair.tsx`、`OiOiRedeemDialog.tsx` | 套餐分类选购、内嵌扫码收银台、5s 拼团规则确认、宽屏双栏邀请与用户名自动搜索、未付取消与参团、代理卡密核销 |
| **模型选择与视觉元数据** | `modelVisualMeta.ts`、`ModelBrandBadge.tsx`、`oioiModelPlazaSync.ts`、`OiOiModelConfigDialog.tsx`、`modelConfigUtils.ts` | 真实官方品牌 SVG 徽标映射（`src/icons/extracted/`）、`/api/pricing` 简介优先与真实上下文展示、等宽上浮 Radix Popover 搜索切模型、拓展模式自动联动路由与不兼容模型过滤 |
| **API 接入与安全提示** | `ApiAccessPage.tsx`、`OiOiApiKeyNoticeDialog.tsx` | 5s 合规确认弹窗、脱敏展示/复制 Key、8 种接入代码片段、平滑滚动定位 |
| **体检、汉化与引导** | `OiOiEnvCheckDialog.tsx`、`OiOiDesktopZhUnlockDialog.tsx`、`OiOiQuickGuideDialog.tsx`、`OiOiCodexTutorialDialog.tsx`、`CodexMirrorImageSkillToggle.tsx`、`desktopLaunchFeedback.ts`、`imageCapabilitySync.ts`、`CodexRestartReminderDialog.tsx` | 精简双卡环境体检与 R2 镜像下载、免代理汉化买断解锁、新手聚光灯引导、绘图开关双重保险、统一重启提醒 |
| **门户、公告与邀请** | `TicketsPage.tsx`、`OiOiAnnouncementDialog.tsx`、`OiOiInviteDialog.tsx` | 历史工单与提交（含返利申请跳转）、单次公告与定向拼团弹窗、邀请链接与邀请记录弹窗 |

### 5.3 状态管理与本地缓存键
- **CC Switch 核心资源**：统一走 TanStack Query（`src/lib/query/`），围绕 `providers`、`skills`、`mcp`、`proxy`、`settings`、`usage`、`sessions` 维护失效与同步。
- **OiOi 首页与模型元数据缓存**：
  - `oioiAccountPanelCache.ts`：模块快照 + `localStorage`（`oioi-codex:account-panel-snapshot:v1`），实现冷启动秒开与静默刷新不闪烁；
  - `oioiModelPlazaSync.ts`：5 分钟 TTL + 并发去重（in-flight promise）复用 `/api/pricing` 数据。
- **主要 `localStorage` / `sessionStorage` 去重键**：
  - `oioi-codex.announcement.seen.v1` / `oioi-codex.group-notice.seen.v1`（[oioiAnnouncement.ts](../src/lib/oioiAnnouncement.ts)）
  - `oioi-codex.group-celebrated.v1` / `oioi-codex.pending-leader-groups.v1`（[oioiGroupCelebration.ts](../src/lib/oioiGroupCelebration.ts)）
  - `oioi-codex:known-subscriptions:v1`（[oioiSubscriptionCelebration.ts](../src/lib/oioiSubscriptionCelebration.ts)）
  - `oioi-codex:topup-orders-seen:v1`（订单 Tab 未读红点）
  - `oioi-codex:api-key-notice-ack:v1`（API Key 5s 合规确认）
  - `oioi-codex:quickGuideSeen:v1`（新手引导一次性标记）
  - `oioi-codex:lowBalancePrompted:<accountKey>`（低余额会话级提示去重）

---

## 六、Rust 后端架构（`src-tauri/src/`）

### 6.1 进程入口与启动生命周期
1. **[main.rs](../src-tauri/src/main.rs)**：
   - 若命令行参数包含 `--mcp-chatgpt-image`，**立即短路**进入原生 stdio MCP Server（[mcp_image_server.rs](../src-tauri/src/mcp_image_server.rs)），不拉起 GUI 窗口；
   - Linux 下自动注入 WebKitGTK `DMA-BUF` / 合成模式兼容环境变量。
2. **[lib.rs](../src-tauri/src/lib.rs)** 启动初始化序列：
   - 初始化 `~/.oioi-codex/oioi-codex.db`（Schema 低于 `29` 时先备份再迁移）；
   - 运行 `SkillService::ensure_builtin_skills_on_startup` 自动安装/静默升级 `builtin:chatgpt-image`；
   - 运行 `McpService::ensure_builtin_image_mcp_on_startup` 确保 `oioi_image` MCP 在 Codex 中就绪；
   - 若发现历史遗留 `stack`（聚合）模式，启动期自动降级为 `route`；
   - 按需从本机既有配置导入 MCP / 提示词（仅表空时触发）；
   - 注册 Deep-Link（`oioi-codex://` 或 `oioi-gpt://`）、托盘菜单、macOS 26 标题栏同步修复（[macos_tray_window.rs](../src-tauri/src/macos_tray_window.rs)）以及 **405 处命令注册项**（含 41 个 `oioi_account_*`）。

### 6.2 本地持久化与文件边界
- **`~/.oioi-codex/oioi-codex.db`**（SQLite，当前 `SCHEMA_VERSION = 29`，定义于 [schema.rs](../src-tauri/src/database/schema.rs)）：
  - 核心 17 张表：`providers`、`provider_endpoints`、`mcp_servers`、`prompts`、`skills`、`skill_repos`、`settings`、`proxy_config`、`provider_health`、`proxy_request_logs`、`model_pricing`、`stream_check_logs`、`proxy_live_backup`、`usage_daily_rollups`、`session_log_sync`、`session_usage_dedup`、`profiles`。
  - 通过 [config.rs](../src-tauri/src/config.rs) 隔离于 `~/.cc-switch/`，Windows 下严格使用 `SHGetKnownFolderPath` 防止第三方注入 `HOME` 导致数据目录漂移（测试可通过 `CC_SWITCH_TEST_HOME` 隔离）。
- **`~/.oioi-codex/oioi_session.json`**：私钥权限落盘，保存 `accessToken`（2h JWT）、`refreshToken`（90d 滚动）及多因素 SHA-256 签名的 `desktop_zh_entitlement`；刷新全程受 `OIOI_SESSION_LOCK` 互斥保护。
- **`~/.codex/config.toml` & `~/.codex/auth.json`**：仅维护托管 Provider `oioi-managed` 的受控 `sk-` Key、`base_url` 与模型目录，不破坏用户手动维护的其他表（配合 [codexConfigUtils.ts](../src/utils/codexConfigUtils.ts) 快照校验）。

### 6.3 核心子系统说明

| 子系统 | 关键文件 | 设计要点 |
| --- | --- | --- |
| **账号、支付与环境体检** | [oioi_account.rs](../src-tauri/src/oioi_account.rs)、[commands/oioi_account.rs](../src-tauri/src/commands/oioi_account.rs) | 内嵌防探测登录窗 `oioi-oauth-login`（禁用右键 / F12 / DevTools）+ S256 PKCE + `127.0.0.1:<port>/callback`；内嵌支付窗 `oioi-payment-checkout` 兜底；Rosetta 2 识别（`sysctl.proc_translated`）纠正 Apple Silicon 架构下载；R2 安装包流式下载与 SHA-256 校验 |
| **连接模式与本地代理** | `src-tauri/src/mode/`、`src-tauri/src/proxy/` | UI 仅暴露「原生官网模式」（`direct`）与「Codex 拓展模式」（`route`），遗留 `stack` 自动降级；本地 Axum + Hyper 代理支持 `/v1/images/edits` 二进制安全 `multipart/form-data` 透传与独立路由模型名重写 |
| **免代理一键汉化引擎** | [codex_desktop_zh.rs](../src-tauri/src/codex_desktop_zh.rs) | 纯运行时 CDP 回环 WebSocket 注入 `zh-CN` 与 Statsig `enable_i18n` / `locale_source`，**不修改官方客户端磁盘文件或代码签名**；兼容 macOS 与 Windows（含 MSIX）；受 `desktop_zh_entitlement_sig` 签名守卫保护 |
| **内置绘图 MCP 与 Skill** | [mcp_image_server.rs](../src-tauri/src/mcp_image_server.rs)、[services/skill/builtin.rs](../src-tauri/src/services/skill/builtin.rs)、[SKILL.md](../src-tauri/builtin-skills/chatgpt-image/SKILL.md)、[chatgpt_image.mjs](../src-tauri/builtin-skills/chatgpt-image/scripts/chatgpt_image.mjs) | 原生 stdio MCP `oioi_image` 直接在 Codex 宿主机 MCP 进程池运行，避免沙箱网络弹窗；同步内置 `builtin:chatgpt-image` v1.2.1 离线 Skill，共享 `$CODEX_HOME/config.toml` / `auth.json` |
| **macOS 26 窗口与跨平台探测** | [macos_tray_window.rs](../src-tauri/src/macos_tray_window.rs)、[misc.rs](../src-tauri/src/commands/misc.rs)、[tauri.conf.json](../src-tauri/tauri.conf.json) | `hiddenTitle: true` + 同步恢复红绿灯 inset 解决 macOS 26 标题重叠；跨平台 `RuntimeBinaryProbe` 使用登录 Shell PATH 回退与 `CommandDeadline` 超时保护 |

---

## 七、进一步阅读

- 生态联动、41 个 `oioi_account_*` 命令与主站 HTTP 对照：[oioi-ecosystem-integration-zh.md](oioi-ecosystem-integration-zh.md)
- 环境搭建、测试套件、CI/CD 与 6 处发版清单：[development-and-release-zh.md](development-and-release-zh.md)
- 历史版本变更明细：[CHANGELOG.md](../CHANGELOG.md)
