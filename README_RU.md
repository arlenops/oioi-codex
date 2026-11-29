# OiOi-Codex

[English](README.md) | [简体中文](README_ZH.md) | [繁體中文](README_ZH-TW.md) | [日本語](README_JA.md) | [한국어](README_KO.md) | [Türkçe](README_TR.md) | Русский | [Deutsch](README_DE.md) | [Changelog](CHANGELOG.md)

OiOi-Codex — настольное приложение для управления поставщиками Codex, MCP, подсказками (`AGENTS.md`), Skills, локальным прокси, расходом и сессиями.

Данные хранятся в `~/.oioi-codex` (`oioi-codex.db`). Каталог не общий с CC Switch (`~/.cc-switch`), старые данные не переносятся.

Глубокие ссылки имеют вид `oioi-codex://v1/import?...`.

Обновления публикуются в GitHub Releases: https://github.com/arlenops/oioi-codex/releases

## Build

```bash
pnpm install
pnpm tauri dev
```

## Attribution

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
