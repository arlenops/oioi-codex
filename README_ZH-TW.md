# OiOi-Codex

[English](README.md) | [简体中文](README_ZH.md) | 繁體中文 | [日本語](README_JA.md) | [한국어](README_KO.md) | [Türkçe](README_TR.md) | [Русский](README_RU.md) | [Deutsch](README_DE.md) | [Changelog](CHANGELOG.md)

OiOi-Codex 是一個桌面應用，用來管理 Codex 的供應商、MCP、提示詞（`AGENTS.md`）、Skills、本機代理、用量和會話。

資料目錄是 `~/.oioi-codex`（資料庫檔案 `oioi-codex.db`）。與 CC Switch 的 `~/.cc-switch` 完全隔離，不會遷移舊資料。

深鏈格式為 `oioi-codex://v1/import?...`。

更新發佈在 GitHub Releases：https://github.com/arlenops/oioi-codex/releases

## Build

```bash
pnpm install
pnpm tauri dev
```

## Attribution

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
