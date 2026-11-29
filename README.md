# OiOi-Codex

English | [简体中文](README_ZH.md) | [繁體中文](README_ZH-TW.md) | [日本語](README_JA.md) | [한국어](README_KO.md) | [Türkçe](README_TR.md) | [Русский](README_RU.md) | [Deutsch](README_DE.md) | [Changelog](CHANGELOG.md)

OiOi-Codex is a desktop app for managing Codex providers, MCP servers, prompts (`AGENTS.md`), Skills, a local proxy, usage, and sessions.

Data is stored in `~/.oioi-codex` (`oioi-codex.db`). It is not shared with CC Switch, and this app does not migrate an existing `~/.cc-switch` directory.

Deep links use `oioi-codex://v1/import?...`.

Updates are published as GitHub Releases: https://github.com/arlenops/oioi-codex/releases

## Build

```bash
pnpm install
pnpm tauri dev
```

## Attribution

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
