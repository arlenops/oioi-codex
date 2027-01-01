# OiOi-Codex / OiOi-GPT 生态接入与跨仓契约

- **核对日期**：2026-12-30
- **桌面端仓库**：`/Users/arlen/code/moyan_codex`（远端 `https://github.com/arlenops/oioi-codex.git`，分支 `main`，基线 **`v0.4.64`**）
- **兄弟主仓库**：`/Users/arlen/code/moyan_ai`（分支 `codex/moyan`，基线 **`0.10.40`**；本窗口默认仅对照阅读，修改需用户另行授权）

本文聚焦 **OiOi 桌面端（官方版 `OiOi-Codex` / 代理版 `OiOi-GPT`）与 OIOI 主站后端（`moyan_oioi`）、New API 中转站（`api.oioibot.com`）、Dulupay 收银台及 Cloudflare R2 分发桶之间的三面架构、关键业务机制与 41 个 `oioi_account_*` 接口对照**。桌面端内部代码分层请见 [architecture-zh.md](architecture-zh.md)。

> **公开仓保密提示**：本仓为公开 GitHub 仓库，本文不包含任何服务器 IP、SSH 端口、宿主机路径或凭据。主站服务端与运维完整拓扑请参阅主仓库 `docs/features/codex/ecosystem-architecture.md` 与 `AI_HANDOFF.md`。

---

## 一、当前落地与版本基线总览（2026-12-30）

| 组件 | 所在仓库 / 公共入口 | 基线状态 | 核心职责 |
| --- | --- | --- | --- |
| **官方版 `OiOi-Codex`** | 本仓 `main`（默认编译） | `v0.4.64` | 订阅分类选购、客户端内扫码收银台、两人 9 折拼团、免代理一键汉化买断、API 接入页、品牌化模型选择器、工单/站内信/邀请与环境体检 |
| **代理版 `OiOi-GPT`** | 本仓 `main`（`agent-edition`） | `v0.4.64` | `?channel=agent` 隔离防跳单、仅开放卡密激活码核销与记录；复用汉化买断、API 页、工单/站内信与环境体检 |
| **OIOI 主站后端 & 管理后台** | 主仓 `/Users/arlen/code/moyan_ai`（`codex/moyan`） | `0.10.40` | 统一 OAuth2 PKCE 认证、双层 PAT 托管子账号编排、订阅防重绑定、Dulupay `mapi.php` 收银与回调验签、拼团状态机、代理卡密台账、合并返利结算、`/app/codex` 后台 |
| **OIOI 独立官网首页** | `https://oioibot.com/`（主仓 `oioi_home/`） | 在线 | 产品展示、OS 自动识别下载与会员入口 |
| **New API 中转站** | `https://api.oioibot.com`（原版 `QuantumNous/new-api`） | 零改源码 | 模型推理数据面与原生订阅承载；桌面端绝不持有管理员/子账号 PAT |
| **Cloudflare R2 发布桶** | `https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev` | 在线 | 分前缀托管 `releases/oioi-codex/`、`releases/oioi-gpt/`、`releases/chatgpt-desktop/`（严禁与画布媒体桶混用） |

---

## 二、三面架构与核心隔离设计

```mermaid
flowchart LR
    User["用户"] --> Official["官方版 OiOi-Codex\n(~/.oioi-codex)"]
    User --> Agent["代理版 OiOi-GPT\n(?channel=agent · ~/.oioi-codex)"]

    Official -->|"控制面: PKCE / 订阅 / 拼团 / 汉化 / 工单"| Backend["OIOI 主站后端\n(oioiart.com / www.oioiai.net)\n/oauth/* · /api/codex/*"]
    Agent -->|"控制面: PKCE(?channel=agent) / 卡密 / 汉化 / 工单"| Backend

    Official -->|"写入 oioi-managed (仅 sk- Key)"| CodexCLI["本机 Codex CLI / Desktop\n(~/.codex/)"]
    Agent -->|"写入 oioi-managed (仅 sk- Key)"| CodexCLI

    CodexCLI -->|"数据面: /v1/responses · /v1/images/*"| NewAPI["New API 中转站\n(api.oioibot.com · 零改源码)"]
    Official -.->|"数据面: /v1/models · /api/pricing"| NewAPI
    Agent -.->|"数据面: /v1/models · /api/pricing"| NewAPI

    Official -.->|"分发面: 自动更新 / 镜像下载"| R2["Cloudflare R2 发布桶\n(oioi-codex / oioi-gpt / chatgpt-desktop)"]
    Agent -.->|"分发面: 自动更新 / 镜像下载"| R2

    Backend -->|"Admin PAT + User PAT (服务端加密)\n托管子账号 cdx_u<userId>"| NewAPI
    Backend -->|"mapi.php 扫码 & 回调验签"| Dulupay["Dulupay 收银台"]
```

### 关键机制与安全边界
1. **双版本同源与防跳单（`OiOi-Codex` vs `OiOi-GPT`）**：
   - 默认编译官方版 `OiOi-Codex`；开启 `--features agent-edition` 与 `VITE_APP_EDITION=agent` 编译代理版 `OiOi-GPT`。
   - 代理版登录全程携带 `?channel=agent` 并在 `exchange` 时上报 `edition: "agent"`；前端隐藏官网外链、订阅售价与拼团入口，仅开放卡密核销（`OiOiRedeemDialog`）。**免代理汉化买断保持直付主站 Dulupay，不走卡密。**
2. **统一 OAuth2 PKCE + 独立桌面会话**：
   - 使用内嵌防探测 OAuth 窗口 `oioi-oauth-login`（禁用右键 / `F12` / DevTools 快捷键）配合 S256 PKCE 与 RFC 8252 本地回环 `http://127.0.0.1:<port>/callback`（兼容 `oioi-codex://` / `oioi-gpt://`）。
   - `~/.oioi-codex/oioi_session.json` 仅存 2h `accessToken`（`TokenUse="codex_access"`，服务端拒绝越权访问画布与管理接口）与 90 天滚动 `refreshToken`，刷新受 `OIOI_SESSION_LOCK` 互斥保护；主站网页登出递增 `session_version` 不会踢下线已登录桌面端。
3. **双层 PAT 托管隔离（彻底独立于个人 New API 账号）**：
   - 主站为每位桌面端用户维护独立托管子账号 `cdx_u<userId>`，所有 PAT 均在服务端加密落盘，**永不下发桌面端**；客户端 `v0.4.10` 已移除「重置密钥」入口。
   - 桌面端写入 `~/.codex/config.toml` / `auth.json` 的固定 Provider ID 为 `oioi-managed`（[oioi_account.rs](../src-tauri/src/oioi_account.rs#L33)），只含该用户本人受控 `sk-` Key，不篡改用户自定义的其他第三方供应商。
4. **客户端内扫码支付（Dulupay `mapi.php`）与防重开卡**：
   - `create_order` / `create_desktop_zh_order` / `order_pay_session` 支持 `payChannel` 与 `checkoutMode: "qrcode"` 直接在客户端展示二维码（[OiOiInAppCheckoutPanel.tsx](../src/components/oioi/OiOiInAppCheckoutPanel.tsx)）；无法直出码时自动降级到隐身内嵌支付窗 `oioi-payment-checkout` 或经 `https://` 校验的系统浏览器。
   - 订阅履约与卡密核销均由服务端执行**前置快照防重绑定**（重试先查差集认领），避免超时导致重复开卡。
5. **两人 9 折拼团与 24h 超时人工退费**：
   - 价格、9 折优惠与超时扣 5% 手续费应退金额均由服务端计算；前端在发起拼团前强制弹出 5 秒规则确认弹窗（[OiOiGroupBuyRulesConfirmDialog.tsx](../src/components/oioi/OiOiGroupBuyRulesConfirmDialog.tsx)）。
   - 支持团长开团、脱敏用户名/ID 自动搜索、定向站内弹窗邀请/换人、未支付取消（释放限购且兼容晚到付款回调）、好友付款成团双双自动刷新并播放礼花、24h 超时提交人工退款工单。
6. **免代理一键汉化与永久买断防篡改**：
   - 纯运行时 CDP 回环 WebSocket 注入（[codex_desktop_zh.rs](../src-tauri/src/codex_desktop_zh.rs)），不改官方桌面端磁盘文件或代码签名。
   - `oioi_session.json` 以多因素 SHA-256（绑定 `origin`、`user.id`、`refresh_token` 摘要、`paywall_enabled`、`unlocked`）签名持久化授权状态，遇未解锁/撤权/登出/`401` 自动复位开关并抛 `DESKTOP_ZH_UNLOCK_REQUIRED:`。
7. **账务隔离与合并邀请返利边界**：
   - Codex 体系订单均以人民币分 / New API 额度单位计价，与画布积分隔离；仅**付费 `subscription` 订阅履约**会与画布充值合并计入每受邀人前 3 次邀请返利（汉化买断、历史按量包与赠送均不返利）。
8. **内置绘图能力（原生 MCP + Skill）**：
   - 内置原生 stdio MCP 服务 `oioi_image`（[mcp_image_server.rs](../src-tauri/src/mcp_image_server.rs)，`--mcp-chatgpt-image`）与离线 `builtin:chatgpt-image` Skill `v1.2.1`（[services/skill/builtin.rs](../src-tauri/src/services/skill/builtin.rs)），启动自动就绪，本地代理同时支持 `/v1/images/edits` 二进制安全 `multipart/form-data` 透传。

---

## 三、全量 Tauri Commands 与主站 HTTP 接口对照

全部 **41 个** `oioi_account_*` 命令定义于 [commands/oioi_account.rs](../src-tauri/src/commands/oioi_account.rs)，前端统一由 [oioiAccount.ts](../src/lib/api/oioiAccount.ts) 的 `oioiAccountApi` 封装，并在 [lib.rs](../src-tauri/src/lib.rs) 注册（受 [registeredCommands.test.ts](../tests/lib/registeredCommands.test.ts) 强校验）。

### 3.1 认证与会话（5 个）

| Command 名 | `oioiAccountApi` 方法 | 对应主站接口 / 机制 | 职责 |
| --- | --- | --- | --- |
| `oioi_account_get_session` | `getSession()` | 本地读取 | 读取 `~/.oioi-codex/oioi_session.json` 会话概要 |
| `oioi_account_login` | `login(origin?)` | `/oauth/authorize` → `POST /api/codex/auth/exchange` → `GET /api/codex/bootstrap` | 内嵌防探测窗 + S256 PKCE 登录并立即同步 `oioi-managed`（代理版附 `channel=agent` / `edition: "agent"`） |
| `oioi_account_cancel_login` | `cancelLogin()` | 本地窗口与监听取消 | 取消进行中的 PKCE 登录并关闭登录窗 |
| `oioi_account_reopen_login` | `reopenLogin()` | 本地窗口聚焦/重建 | 重新拉起或聚焦当前待完成的登录窗口 |
| `oioi_account_logout` | `logout()` | `POST /api/codex/auth/logout` | 吊销服务端桌面会话并清理本地 `oioi_session.json` |

### 3.2 托管引导与模型配置（5 个）

| Command 名 | `oioiAccountApi` 方法 | 对应主站接口 / 机制 | 职责 |
| --- | --- | --- | --- |
| `oioi_account_bootstrap` | `bootstrap()` | `GET /api/codex/bootstrap` | 重新拉取托管实例、受控 Key、订阅与汉化权益并同步 `~/.codex/` |
| `oioi_account_status` | `status()` | `GET /api/codex/status` | 刷新 `subscription`（含失效/过期列表）、余额、汉化权益与未读计数 |
| `oioi_account_set_model` | `setModel(model)` | 本地 DB & TOML 更新 | 更新 `oioi-managed` 默认模型并重写 `~/.codex/config.toml` |
| `oioi_account_fetch_models` | `fetchModels()` | 托管网关 `/v1/models` | 拉取当前托管网关可用模型列表（代理模式下回退读取 SQLite 上游） |
| `oioi_account_save_model_config` | `saveModelConfig(request)` | 本地 DB + 模式控制器 | 保存默认模型与扩展模型目录，按需自动切入/退出「Codex 拓展模式」（`route` / `direct`） |

### 3.3 本机环境体检、启动、定价与测速（8 个）

| Command 名 | `oioiAccountApi` 方法 | 对应路径 / 机制 | 职责 |
| --- | --- | --- | --- |
| `oioi_account_check_environment` | `checkEnvironment()` | 本地探测 | 检测本机 ChatGPT / Codex 桌面端（含 Rosetta 2 架构识别）、可选 CLI 与 `~/.codex/` 配置 |
| `oioi_account_open_desktop_app` | `openDesktopApp(options?)` | 本地拉起 + 可选 CDP 注入 | 启动或 `forceRestart` 桌面端，经签名校验后注入免代理汉化 |
| `oioi_account_get_desktop_zh_launch` | `getDesktopZhLaunch()` | 本地读取 + 签名校验 | 读取「免代理一键汉化」开关（未解锁或签名无效返回 `false`） |
| `oioi_account_set_desktop_zh_launch` | `setDesktopZhLaunch(enabled)` | 本地设置 + 签名守卫 | 启停汉化开关（未解锁抛出 `DESKTOP_ZH_UNLOCK_REQUIRED:`） |
| `oioi_account_get_desktop_installer_info` | `getDesktopInstallerInfo()` | R2 `releases/chatgpt-desktop/manifest.json` | 获取匹配当前 OS / 架构的官方桌面端镜像信息（含 Rosetta 2 纠偏） |
| `oioi_account_download_desktop_installer` | `downloadDesktopInstaller()` | 流式下载 R2 镜像 | 流式下载、推送 `oioi-desktop-installer-progress` 事件并校验 SHA-256 后打开安装包 |
| `oioi_account_test_connectivity` | `testConnectivity()` | OiOi 健康接口 + `/v1/models` | 测试主站与托管网关连通性、鉴权、模型数及延迟 |
| `oioi_account_list_model_pricing` | `listModelPricing()` | `https://api.oioibot.com/api/pricing` | 拉取可见模型计费、厂商图标/名称、真实简介与分组倍率 |

### 3.4 订阅套餐、订单、内嵌支付与汉化买断（9 个）

| Command 名 | `oioiAccountApi` 方法 | 对应主站接口 / 机制 | 职责 |
| --- | --- | --- | --- |
| `oioi_account_list_plans` | `listPlans()` | `GET /api/codex/plans` | 获取在售订阅套餐、动态分类 `categories` 与可用支付通道 `availablePayChannels` |
| `oioi_account_create_order` | `createOrder(planId, options?)` | `POST /api/codex/orders` | 创建订阅订单并按 `payChannel`/`checkoutMode` 返回扫码或跳转信息 |
| `oioi_account_create_desktop_zh_order` | `createDesktopZhOrder(options?)` | `POST /api/codex/features/desktop-zh/order` | 创建/复用「免代理一键汉化」永久买断订单 |
| `oioi_account_open_payment_url` | `openPaymentUrl(url)` | 系统浏览器 | 强校验 `https://` 后用系统浏览器打开收银台 |
| `oioi_account_open_payment_window` | `openPaymentWindow(url)` | 受控子窗口 `oioi-payment-checkout` | 客户端内嵌降级支付窗口 |
| `oioi_account_close_payment_window` | `closePaymentWindow()` | 关闭子窗口 | 关闭 `oioi-payment-checkout` 支付窗口 |
| `oioi_account_order_pay_session` | `orderPaySession(orderNo, options?)` | `POST /api/codex/orders/:orderNo/pay-session` | 待支付订单原地切换微信/支付宝重新出码（不产生废单） |
| `oioi_account_get_order` | `getOrder(orderNo)` | `GET /api/codex/orders/:orderNo` | 轮询支付/绑定/买断激活状态及最新余额与订阅 |
| `oioi_account_list_orders` | `listOrders()` | `GET /api/codex/orders` | 查询历史订阅、买断与旧按量包订单 |

### 3.5 两人 9 折拼团（8 个）

| Command 名 | `oioiAccountApi` 方法 | 对应主站接口 | 职责 |
| --- | --- | --- | --- |
| `oioi_account_create_group_buy` | `createGroupBuy(planId, options?)` | `POST /api/codex/group-buys` | 团长开团并生成团长支付单 |
| `oioi_account_list_group_buys` | `listGroupBuys()` | `GET /api/codex/group-buys` | 查询本人发起或参与的拼团列表 |
| `oioi_account_get_group_buy` | `getGroupBuy(groupNo)` | `GET /api/codex/group-buys/:groupNo` | 查询拼团实时详情与状态 |
| `oioi_account_lookup_group_buy_user` | `lookupGroupBuyUser(query)` | `GET /api/codex/group-buys/lookup-user` | 按用户 ID 或用户名精确检索受邀好友（脱敏） |
| `oioi_account_invite_group_buy_user` | `inviteGroupBuyUser(groupNo, targetUserId)` | `POST /api/codex/group-buys/:groupNo/invite` | 向目标用户定向发送/重发站内弹窗邀请 |
| `oioi_account_cancel_group_buy` | `cancelGroupBuy(groupNo)` | `POST /api/codex/group-buys/:groupNo/cancel` | 团长取消未支付开团并释放限购 |
| `oioi_account_join_group_buy_order` | `joinGroupBuyOrder(groupNo, options?)` | `POST /api/codex/group-buys/:groupNo/join-order` | 受邀好友创建付款单参团（成团后双双履约） |
| `oioi_account_submit_group_buy_refund_ticket` | `submitGroupBuyRefundTicket(groupNo, note?)` | `POST /api/codex/group-buys/:groupNo/refund-ticket` | 24h 超时未成团时提交人工退款工单（扣 5% 手续费） |

### 3.6 代理版卡密核销（2 个）

| Command 名 | `oioiAccountApi` 方法 | 对应主站接口 | 职责 |
| --- | --- | --- | --- |
| `oioi_account_redeem_code` | `redeemCode(code)` | `POST /api/codex/redeem` | 原子核销代理订阅卡密开通套餐 |
| `oioi_account_list_redemptions` | `listRedemptions()` | `GET /api/codex/redemptions` | 查询近 50 条脱敏兑换记录 |

### 3.7 门户工单、站内信与邀请（4 个）

| Command 名 | `oioiAccountApi` 方法 | 对应主站接口 | 职责 |
| --- | --- | --- | --- |
| `oioi_account_get_portal_inbox` | `getPortalInbox()` | `GET /api/codex/portal/inbox` | 读取工单、站内信公告、未读计数及 Codex 专属拼团邀请/过期通知 |
| `oioi_account_get_portal_invites` | `getPortalInvites()` | `GET /api/codex/portal/invites` | 获取邀请链接与邀请返利记录（弹窗内直接展示） |
| `oioi_account_create_ticket` | `createTicket(category, content)` | `POST /api/codex/portal/tickets` | 提交工单（含返利申请/对公/开票，需已认证邮箱） |
| `oioi_account_mark_portal_inbox_read` | `markPortalInboxRead()` | `POST /api/codex/portal/inbox/read` | 标记未读工单回复与站内信为已读 |

### 3.8 内置 Skill 与 MCP（位于 [commands/skill.rs](../src-tauri/src/commands/skill.rs) 与 [mcp_image_server.rs](../src-tauri/src/mcp_image_server.rs)）

| 入口 | 职责 |
| --- | --- |
| `get_builtin_skills` | 列出内置 Skill 目录（如 `builtin:chatgpt-image` `v1.2.1`）、安装状态与更新提示 |
| `install_builtin_skill` | 一键安装/升级内置 Skill 并同步确保 `oioi_image` MCP 就绪 |
| `--mcp-chatgpt-image`（独立 CLI 参数） | 启动原生 stdio MCP Server（`oioi_image`），直接暴露 `generate_image` / `edit_image` 工具 |

---

## 四、主仓服务端对照与常见排障

### 主仓库参考路径（`/Users/arlen/code/moyan_ai`，分支 `codex/moyan`）
- 生态大架构唯一真相源：`docs/features/codex/ecosystem-architecture.md`
- 服务端核心实现：`moyan_oioi/backend/internal/codexnewapi/client.go`、`moyan_oioi/backend/internal/models/codex.go`、`moyan_oioi/backend/internal/httpapi/server.go`、`codex_auth.go`、`codex.go`、`codex_pay.go`、`codex_group_buy*.go`、`codex_redemption*.go`、`codex_admin.go`
- 管理后台前端：`moyan_oioi/web/src/pages/CodexManagementPage.tsx`（`/app/codex`）

### 桌面端高频排障速查

| 现象 | 优先排查路径 |
| --- | --- |
| **Apple Silicon Mac 提示不支持下载 GPT 客户端** | 确认是否运行于 Rosetta 2 下且已升级至 `v0.4.62+`（含 `sysctl.proc_translated` 检测）；核对 R2 `releases/chatgpt-desktop/manifest.json` |
| **切换模型 / 拓展模式 / 汉化后未生效** | Codex 客户端需**完全退出并重启**（点击重启提醒弹窗中的「立即重启」按钮）；确认 `~/.codex/config.toml` 中 `oioi-managed` 已更新 |
| **免代理汉化开关自动跳回关闭** | 检查 `oioi_session.json` 中 `desktop_zh_entitlement_sig` 签名校验与服务端是否撤销权益或返回 `401` |
| **拼团邀请好友后未收到弹窗** | 核对目标用户 ID/用户名是否精确匹配、对方客户端是否刷新 `getPortalInbox()`，可在拼团详情点击「再次发送」 |
| **代理版卡密核销提示限购拦截** | 上游 New API 对应套餐若设置了 `max_purchase_per_user > 0`，复购/续费需联系管理员在上游将限购改为 `0` |
| **客户端未收到新版本更新提示** | 检查 GitHub Actions `Release` / `Release Agent Edition` 与 R2 上传任务是否全部成功，核对对应前缀的 `latest.json` |
