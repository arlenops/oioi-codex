# OiOi-Codex

[English](README.md) | [简体中文](README_ZH.md) | [繁體中文](README_ZH-TW.md) | [日本語](README_JA.md) | 한국어 | [Türkçe](README_TR.md) | [Русский](README_RU.md) | [Deutsch](README_DE.md) | [Changelog](CHANGELOG.md)

OiOi-Codex는 Codex 공급자, MCP, 프롬프트(`AGENTS.md`), Skills, 로컬 프록시, 사용량, 세션을 관리하는 데스크톱 앱입니다.

데이터는 `~/.oioi-codex`(`oioi-codex.db`)에 저장합니다. CC Switch의 `~/.cc-switch`와 분리되며 기존 데이터는 옮기지 않습니다.

딥 링크 형식은 `oioi-codex://v1/import?...` 입니다.

업데이트는 GitHub Releases에 게시합니다: https://github.com/arlenops/oioi-codex/releases

## Build

```bash
pnpm install
pnpm tauri dev
```

## Attribution

Based on [CC Switch](https://github.com/farion1231/cc-switch) (MIT).

Copyright (c) 2025 Jason Young. See [LICENSE](LICENSE).
