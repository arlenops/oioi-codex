# OiOi-Codex

[English](README.md) | [简体中文](README_ZH.md) | [繁體中文](README_ZH-TW.md) | [日本語](README_JA.md) | [한국어](README_KO.md) | [Türkçe](README_TR.md) | [Русский](README_RU.md) | Deutsch | [Changelog](CHANGELOG.md)

OiOi-Codex ist eine Desktop-App zum Verwalten von Codex-Anbietern, MCP-Servern, Prompts (`AGENTS.md`), Skills, einem lokalen Proxy, Nutzung und Sitzungen.

Die Daten liegen in `~/.oioi-codex` (`oioi-codex.db`). Sie werden nicht mit CC Switch (`~/.cc-switch`) geteilt, und alte Daten werden nicht übernommen.

Deep Links haben die Form `oioi-codex://v1/import?...`.

Aktualisierungen erscheinen als GitHub Releases: https://github.com/arlenops/oioi-codex/releases

## Build

```bash
pnpm install
pnpm tauri dev
```

## Attribution

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
