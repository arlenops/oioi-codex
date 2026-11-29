# OiOi-Codex

[English](README.md) | 简体中文 | [繁體中文](README_ZH-TW.md) | [日本語](README_JA.md) | [한국어](README_KO.md) | [Türkçe](README_TR.md) | [Русский](README_RU.md) | [Deutsch](README_DE.md) | [Changelog](CHANGELOG.md)

OiOi-Codex 是一个桌面应用，用来管理 Codex 的供应商、MCP、提示词（`AGENTS.md`）、Skills、本地代理、用量和会话。

数据目录是 `~/.oioi-codex`（数据库文件 `oioi-codex.db`）。与 CC Switch 的 `~/.cc-switch` 完全隔离，不会迁移旧数据。

深链格式为 `oioi-codex://v1/import?...`。

更新发布在 GitHub Releases：https://github.com/arlenops/oioi-codex/releases

## 构建

```bash
pnpm install
pnpm tauri dev
```

## 署名

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
