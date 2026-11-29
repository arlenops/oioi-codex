# OiOi-Codex

[English](README.md) | [简体中文](README_ZH.md) | [繁體中文](README_ZH-TW.md) | [日本語](README_JA.md) | [한국어](README_KO.md) | Türkçe | [Русский](README_RU.md) | [Deutsch](README_DE.md) | [Changelog](CHANGELOG.md)

OiOi-Codex, Codex sağlayıcılarını, MCP sunucularını, istemleri (`AGENTS.md`), Skills'i, yerel vekil sunucuyu, kullanımı ve oturumları yöneten bir masaüstü uygulamasıdır.

Veriler `~/.oioi-codex` (`oioi-codex.db`) içindedir. CC Switch'in `~/.cc-switch` diziniyle paylaşılmaz ve eski veriler taşınmaz.

Derin bağlantı biçimi `oioi-codex://v1/import?...` şeklindedir.

Güncellemeler GitHub Releases üzerinden yayımlanır: https://github.com/arlenops/oioi-codex/releases

## Build

```bash
pnpm install
pnpm tauri dev
```

## Attribution

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
