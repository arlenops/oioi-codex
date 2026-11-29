# OiOi-Codex

[English](README.md) | [简体中文](README_ZH.md) | [繁體中文](README_ZH-TW.md) | 日本語 | [한국어](README_KO.md) | [Türkçe](README_TR.md) | [Русский](README_RU.md) | [Deutsch](README_DE.md) | [Changelog](CHANGELOG.md)

OiOi-Codex は、Codex のプロバイダ、MCP、プロンプト（`AGENTS.md`）、Skills、ローカルプロキシ、使用量、セッションを管理するデスクトップアプリです。

データは `~/.oioi-codex`（`oioi-codex.db`）に保存します。CC Switch の `~/.cc-switch` とは分離され、旧データは移行しません。

ディープリンクは `oioi-codex://v1/import?...` です。

更新は GitHub Releases で公開します: https://github.com/arlenops/oioi-codex/releases

## Build

```bash
pnpm install
pnpm tauri dev
```

## Attribution

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
