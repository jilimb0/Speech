# Speech Roadmap

*Last updated: November 2026*

## Shipped (`v0.1.0`)

- [x] **Monorepo Architecture:** `@speech/api` (Fastify 5 + `@tgwrapper/core` webhook), `@speech/bot` (polling), `@speech/web-miniapp` (React 19 + Vite 8 + `@ui-construction-library/*`), `@speech/analysis`, `@speech/sessions`, `@speech/speech`, `@speech/shared`, and `services/http-bridge`.
- [x] **Dual STT & Resilience (`ADR-0001`):** Managed OpenAI Whisper + self-hosted `faster-whisper` (Raspberry Pi + Tailscale Funnel), `SHA-256(audioBuffer + language + model)` 7-day deduplication cache, 30s `AbortController` timeout with Full Jitter retries, and zero raw audio buffer retention.
- [x] **Perimeter Security (`ADR-0002`):** Mandatory HMAC-SHA256 TMA `initData` auth (dev bypass banned in production), 20 MB upload cap, and container magic-bytes validation (`OGG`, `WAV`, `MP3`, `MP4/M4A`, `FLAC`).
- [x] **Russian/English Filler Analysis & AI Coach:** Filler dictionary (`services/analysis`), WPM speech-rate scoring (20–100 scale), AI Coach recommendations, Telegram Stars monetization, and B2B transcription endpoint.

---

## Upcoming Milestones

### v0.2.0 — Coaching Depth & Self-Hosted Scale
- [ ] **Custom Personal Filler Lists:** Per-user stop-word dictionaries and speaker-calibrated baseline speech-rate profiles.
- [ ] **Pause & Intonation Prosody Metrics:** Silence-gap ratio and pacing variance charts in `@speech/web-miniapp`.
- [ ] **Multi-Worker Whisper Queue:** BullMQ job queue decoupling long audio uploads (>60s) from Fastify HTTP request lifecycle with progress notifications in Telegram.
- [ ] **In-Browser Whisper (WebGPU):** Not working yet, all audio is transcribed on the server. Only an unused adapter exists (`apps/web-miniapp/src/api/webgpuWhisper.ts`); it still needs an ASR runtime with a model loader and a call from a recording flow.

### v0.3.0 — B2B API & Team Analytics
- [ ] **Team / Sales Call Dashboards:** Aggregated filler-rate trends and coaching scorecards via the B2B transcription API with API key rotation and usage quotas.
- [ ] **Multi-Language Expansion:** Dedicated filler dictionaries and scoring calibration for Ukrainian and Spanish voice coaching.
