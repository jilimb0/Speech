# Changelog

## Unreleased

### Changed
- **Recognised text is kept for 1 day instead of 7 (`ADR-0001`):** it is now erased on time, also when the same recording does not come again.

## 0.1.0 (2026-11-19)

### Added
- **Full-Stack Monorepo (`@speech/*`):** Fastify 5 API (`@speech/api`) with `@tgwrapper/core` Telegram bot integration, standalone polling runner (`@speech/bot`), React 19 + Vite 8 Telegram Mini App (`@speech/web-miniapp`) with `HistoryScreen`, `SessionDetailScreen`, `ProgressScreen`, `PremiumScreen`, and `@ui-construction-library/*` DataTable.
- **Filler Detection & AI Speech Coach (`@speech/analysis`):** Russian and English filler-word dictionaries, speech-rate WPM calculation, 20–100 fluency scoring, and AI Coach feedback generation.
- **Dual Whisper STT & Deduplication (`@speech/speech`, `ADR-0001`):** Support for managed OpenAI Whisper and self-hosted `faster-whisper` via `services/http-bridge`, `SHA-256(audioBuffer + language + model)` 7-day cache, 30s timeout with Full Jitter retries, and 24h audio TTL / zero raw audio retention.
- **Perimeter Security & B2B API (`ADR-0002`):** Mandatory HMAC-SHA256 TMA `initData` verification, 20 MB audio limit with magic-bytes validation, B2B transcription endpoint (`/api/b2b/transcribe`), and `X-Correlation-ID` observability + `/healthz`.
- **Quality & CI:** 79+ Vitest tests across API, services, and web-miniapp, Biome lint/format, `udpa-gate.yml`, and Raspberry Pi + Tailscale Funnel deployment (`docs/PI-SETUP.md`).
