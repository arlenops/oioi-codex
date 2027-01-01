# OiOi-Codex / OiOi-GPT：接手与交接书

- **交接快照日期**：2026-12-30（UTC+8）
- **仓库**：`/Users/arlen/code/moyan_codex`（远端 `https://github.com/arlenops/oioi-codex.git`，公开仓库）
- **本文定位**：新开发者、项目组长与 AI 助手的快速接手入口、当前版本基线、不可触碰红线与核对指令。本文不含任何服务器私有地址、内部路径或密钥，也不构成提交或推送授权。

---

## 1. 先读顺序与单一真相源

不要依赖旧聊天记录猜测架构，按以下顺序阅读：

1. [AGENTS.md](AGENTS.md)：仓库工作约束、分支/推送/格式红线与跨仓边界；
2. 本文（快速掌握双版本基线、里程碑与禁区）；
3. [docs/README.md](docs/README.md)：区分现行 OiOi 文档与上游 CC Switch 历史归档；
4. [docs/architecture-zh.md](docs/architecture-zh.md)：**桌面端整体框架、前后端分层与 CC Switch 裁剪边界（组长评审首推）**；
5. [docs/oioi-ecosystem-integration-zh.md](docs/oioi-ecosystem-integration-zh.md)：控制面/数据面/分发面架构、41 个 `oioi_account_*` Tauri 命令对照与跨仓契约；
6. [docs/development-and-release-zh.md](docs/development-and-release-zh.md)：本地开发、双版本构建、测试与 GitHub Actions / R2 发版流程。

---

## 2. 仓库与生态基线（2026-12-30）

| 资产 | 仓库 / 公共入口 | 当前基线状态 |
| --- | --- | --- |
| **桌面端仓库（双版本同源）** | `/Users/arlen/code/moyan_codex`（分支 `main`） | **`v0.4.64`** @ `36d957dc`；默认编译官方版 `OiOi-Codex`，`--features agent-edition` + `VITE_APP_EDITION=agent` 编译代理推广版 `OiOi-GPT` |
| **主站后端 / 后台 / 画布 / 官网** | `/Users/arlen/code/moyan_ai`（分支 `codex/moyan`，独立仓） | 已于 `2026-12-30` 收敛为**单目录**（原 `moyan_ai-decimal-points`、`moyan_ai-unified` 已退役清理）；主站基线 **`0.10.40`** |
| **独立官网首页** | `https://oioibot.com/`（源码位于主仓 `oioi_home/`） | 负责产品介绍、OS 自动识别下载与会员入口 |
| **New API 中转站** | `https://api.oioibot.com`（原版 `QuantumNous/new-api`） | **零改源码**；桌面端仅持本人受控 `sk-` API Key 访问数据面，绝不直连管理员接口 |
| **客户端分发桶（R2 公开读）** | `https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev` | 分前缀托管 `releases/oioi-codex/`、`releases/oioi-gpt/`、`releases/chatgpt-desktop/`（与画布媒体桶严格隔离） |

接手前先执行只读核对（不要自动 checkout、pull、reset 或 push）：

```bash
cd /Users/arlen/code/moyan_codex
pwd && git status -sb && git branch --show-current && git log -8 --oneline
```

如任务需联动主站接口，先取得用户明确授权，再到 `/Users/arlen/code/moyan_ai` 阅读其 `AGENTS.md`、`AI_HANDOFF.md` 与 `docs/features/codex/ecosystem-architecture.md`。

---

## 3. 版本演进里程碑速查（`v0.2.0` → `v0.4.64`）

| 阶段 / 版本 | 主要演进内容 | 详查位置 |
| --- | --- | --- |
| `v0.2.0`–`v0.4.10` | 独立 `~/.oioi-codex` 数据目录、OAuth2 PKCE 登录、12 列 Bento 账号面板、订阅双进度条与 7 天倒计时、环境体检与 R2 镜像下载、移除「重置密钥」并清理品牌残留 | [CHANGELOG.md](CHANGELOG.md) |
| `v0.4.11`–`v0.4.22` | 「模型配置」弹窗与扩展模型自动路由、隐藏聚合模式（`stack -> route`）、免代理一键汉化（CDP 注入 + 永久买断签名守卫）、内置 `chatgpt-image` Skill 与 `/images/edits` 透传、工单/站内信互通 | [docs/oioi-ecosystem-integration-zh.md](docs/oioi-ecosystem-integration-zh.md) |
| `v0.4.23`–`v0.4.55` | 双版本构建上线（代理版 `OiOi-GPT` + 卡密核销 + `?channel=agent` 防跳单）、内置原生 stdio MCP `oioi_image`、内嵌防探测 OAuth 窗、站内信公告弹窗、邀请好友弹窗与返利申请入口、水位气泡升级、多套餐折叠导轨与重启提醒弹窗 | [docs/architecture-zh.md](docs/architecture-zh.md) |
| `v0.4.56`–`v0.4.60` | 客户端内扫码收银台（Dulupay `mapi.php` + 隐身内嵌支付窗兜底）、两人 9 折拼团（宽屏双栏邀请、5s 规则确认、未付取消与 24h 超时退费工单）、礼花特效（支付/成团/新套餐）、订单 Tab 未读红点 | [docs/oioi-ecosystem-integration-zh.md](docs/oioi-ecosystem-integration-zh.md) |
| `v0.4.61`–`v0.4.64` | 新增「API」接入与密钥页（5s 合规确认 + 8 种代码片段）、精简双卡环境体检、macOS 26 标题栏防重叠与红绿灯同步修正、Rosetta 2 识别 Apple Silicon 安装包、首页模型选择器升级（真实品牌 SVG + 简介 + 上下文 + 等宽上浮菜单） | [CHANGELOG.md](CHANGELOG.md) |

---

## 4. 不可触碰的工程与业务红线

| 领域 | 约束 |
| --- | --- |
| **Codex-only 边界** | 仅面向 Codex；上游 CC Switch 的多应用视图（`auth`、`plugins`、`apps`）与聚合模式（`stack`）保持隐藏/自动降级，不得回流 |
| **推送与发版授权** | **未经用户明确要求绝不 `git push`（含标签）**；推标签须显式 `git push origin v<版本>`（或 `gpt-v<版本>`），禁用 `git push --tags` |
| **上游合入红线** | 严禁直接合入原版 CC Switch 的 `main` / `develop` 覆盖 OiOi 品牌、数据目录隔离与账号体系 |
| **本地数据隔离** | 状态目录固定为 `~/.oioi-codex/`（`oioi-codex.db`、`oioi_session.json`），绝不读写或迁移 `~/.cc-switch/`；写入 `~/.codex/` 时仅维护 `oioi-managed`，不破坏用户自定义供应商 |
| **双版本隔离** | 官方版（`OiOi-Codex`）与代理版（`OiOi-GPT`）共用 `main`；代理版必须保持 `?channel=agent` 全程隔离、隐藏官网/订阅售价，仅保留卡密核销与直付汉化买断 |
| **安全与公开仓保密** | 客户端绝不持有 New API 管理员/子账号 PAT；本仓为公开仓库，**严禁提交服务器 IP、SSH 端口、内部部署路径、密钥或测试账密** |
| **格式化与 README 校验** | **禁止全仓执行 `pnpm format`**（仅对改动文件跑 `npx prettier --write`）；改动根目录 `README*.md` 须 8 份同步并通过 [readmeParity.test.ts](tests/config/readmeParity.test.ts) |
| **发版 6 处同步与跨仓顺序** | 每次发版同步 `package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`、`CHANGELOG.md`、`src/whats-new/<版本>.json`；跨仓接口变更必须**先发主站后端（测试 → 正式），验收后再发桌面端** |

---

## 5. 凭据与密钥管理原则

- R2 上传凭据与签名私钥统一托管在 GitHub 仓库 `arlenops/oioi-codex` 的 `release` Environment Secrets 中，仅由发布工作流按需注入，本地开发与文档中绝不保存。
- New API 管理员 PAT 与托管子账号 User PAT 均在主站服务端加密存库，绝不下发至桌面端或写入日志。

---

## 6. 给新开发者 / AI 的快速开场指令（可直接复制）

```text
你将接手 OiOi-Codex / OiOi-GPT 桌面端独立仓库（/Users/arlen/code/moyan_codex，分支 main）。
先不要修改代码、提交、推送或发版。

按顺序完整阅读：
1. AGENTS.md
2. AI_HANDOFF.md
3. docs/README.md
4. docs/architecture-zh.md
5. docs/oioi-ecosystem-integration-zh.md
6. docs/development-and-release-zh.md

然后执行本地只读检查（pwd、git status -sb、git branch --show-current、git log -8 --oneline），
向我简要总结：当前基线、双版本结构、核心模块边界与待确认事项。
注意本仓为公开仓库，严禁写入服务器 IP、内部路径或任何密钥；未经我明确授权绝不 git push。
```
