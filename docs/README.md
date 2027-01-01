# OiOi-Codex / OiOi-GPT 文档入口

本仓库是 **OiOi 桌面端客户端**（`moyan_codex`，远端 `https://github.com/arlenops/oioi-codex.git`，当前分支 `main`，基线版本 `v0.4.64`），基于 [CC Switch](https://github.com/farion1231/cc-switch) (MIT) 裁剪改造，**仅面向 Codex**，并通过同一套代码双版本编译出官方版 **OiOi-Codex** 与代理推广版 **OiOi-GPT**。

本页是项目组长、接手开发者与 AI 助手查阅本项目整体框架的统一入口。

---

## 按任务阅读

| 需要做什么 | 推荐阅读入口 | 说明 |
| --- | --- | --- |
| 快速接手项目、掌握基线与红线 | [AI_HANDOFF.md](../AI_HANDOFF.md) | `2026-12-30` 快照、双版本/跨仓基线、红线清单与可直接复制的接手指令 |
| 了解开发约束与修改边界 | [AGENTS.md](../AGENTS.md) | 推送红线、跨仓库边界、安全红线、校验命令与代码导航 |
| **评审桌面端整体框架与内部架构** | [桌面端架构总览](architecture-zh.md) | 技术栈、分层图、CC Switch 裁剪边界（Zone A/B/C）、双版本编译、前后端核心子系统 |
| **理清与主站后端 / New API / 支付 / R2 联动** | [OiOi 生态接入与跨仓契约](oioi-ecosystem-integration-zh.md) | 控制面/数据面/分发面架构、41 个 `oioi_account_*` 命令对照、双版本能力矩阵与排障速查 |
| 本地开发、双版本构建、测试与 CI/CD 发版 | [开发、测试与发版指南](development-and-release-zh.md) | 环境要求、单测与契约测试、4 条核心 GitHub Actions 工作流、6 处发版清单 |
| 查看版本演进明细 | [CHANGELOG.md](../CHANGELOG.md) | 按版本记录的功能、修复与改进 |
| 维护应用内更新摘要弹窗 | [src/whats-new/README.md](../src/whats-new/README.md) | 注意：实际校验测试以 `zh` / `en` 双语为准，详见 [whatsNewEntries.test.ts](../tests/config/whatsNewEntries.test.ts) |

> **跨仓库总架构入口**：涉及主站后端（`moyan_oioi`）、管理后台 `/app/codex`、独立官网 `oioibot.com`、New API 管理员接口或运维拓扑时，请联合阅读主仓库（`/Users/arlen/code/moyan_ai`，分支 `codex/moyan`）的 `docs/features/codex/ecosystem-architecture.md` 与 `AI_HANDOFF.md`（本仓为公开仓库，不保存任何服务器 IP、SSH 端口、内部部署路径或密钥）。

---

## 文档分类：现行文档 vs 上游继承参考

由于本仓库派生自 CC Switch，在 `docs/` 下同时存在 **OiOi 现行文档** 与 **上游历史/多应用参考资料**，评审项目框架时请优先看现行文档，避免被上游多应用资料误导：

| 分类 | 文件 / 目录 | 状态说明 |
| --- | --- | --- |
| **现行 OiOi 文档（必读）** | `../AGENTS.md`、`../AI_HANDOFF.md`、`README.md`、`architecture-zh.md`、`oioi-ecosystem-integration-zh.md`、`development-and-release-zh.md` | 随当前 `main`（`v0.4.64`）同步维护，反映真实代码结构 |
| **现行发版与更新记录** | `../CHANGELOG.md`、`../src/whats-new/*.json` | 随每次发版同步更新 |
| **上游参考 / 历史归档（慎用）** | `guides/`、`release-notes/`（`v3.*`–`v4.0.44`）、`user-manual/`、`agy-integration-zh.md`、`copilot-*.md`、`deepseek-*.md`、`kimi-code-integration-zh.md`、`pi-*.md`、`one-click-import.md`、`design-system.html`、`../session-manager.md` | 原版 CC Switch 遗留文档，部分涉及已隐藏或未启用的多应用功能；保留仅供历史追溯与设计参考 |

---

## 文档维护规则

1. **单一真相源**：架构分层以 [architecture-zh.md](architecture-zh.md) 为准，生态契约与 Tauri Command 清单以 [oioi-ecosystem-integration-zh.md](oioi-ecosystem-integration-zh.md) 为准，开发/CI/发版流程以 [development-and-release-zh.md](development-and-release-zh.md) 为准。
2. **公开仓库保密红线**：`arlenops/oioi-codex` 为公开 GitHub 仓库，**严禁**在任何文档、注释、示例或测试夹具中写入服务器 IP、SSH 端口、内网/宿主机部署路径（如 `/root/...`）、真实账号密码、JWT Secret、New API 管理员/用户 PAT、Dulupay 密钥或 R2 Secret。
3. **多语言 README 保护**：根目录 `README.md` 及 7 份多语言 `README_*.md` 受 [readmeParity.test.ts](../tests/config/readmeParity.test.ts) 强校验；日常框架说明与交接信息统一写入 `docs/` 与 `AI_HANDOFF.md`。
4. **链接与代码同步**：新增/重命名 `#[tauri::command]`、调整目录边界或发版工作流时，请同步更新对应文档，并确认相对链接全部有效且 `git diff --check` 无异常。
