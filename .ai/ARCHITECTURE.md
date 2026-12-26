# Architecture: Speech

## 1. Identity & Domain
Speech — Russian filler-word detector and AI speech coach Telegram Mini App (`@speech/api`, `@speech/bot`, `@speech/web-miniapp`, `@speech/analysis`, `@speech/sessions`, `@speech/speech`, `@speech/shared`). Users send voice notes to the Telegram bot or B2B API; the backend transcribes via OpenAI Whisper or self-hosted `faster-whisper` on Raspberry Pi, detects Russian/English filler words, computes speech-rate & fluency scores, and displays session history and coaching feedback in the React Mini App.
- **Status:** active
- **Remote:** `git@github.com:jilimb0/Speech.git`
- **Default Branch:** `master`

## 2. Stack & Runtime
- **Runtime:** TypeScript, Node.js (>=26), Fastify 5, `@tgwrapper/core`, React 19, Vite 8, Tailwind CSS, `@ui-construction-library/*`, PostgreSQL 17, dual OpenAI Whisper (`managed`) / self-hosted `faster-whisper` (`services/http-bridge` on Raspberry Pi), Biome, Vitest, Docker.
- **Directories:** `apps/api`, `apps/bot`, `apps/web-miniapp`, `services/analysis`, `services/sessions`, `services/speech`, `services/http-bridge`, `packages/shared`

## 3. Structural Invariants
- Raw microphone and voice audio buffers must never be persisted after transcription completes (`ADR-0001`).
- Transcription requests in `services/speech/src/speech-service.ts` use `SHA-256(audioBuffer + language + model)` content deduplication (7-day cache TTL) and an `AbortController` timeout (30s; 240s for bot voice messages on the Raspberry Pi) with 3 Full-Jitter retries.
- Audio uploads enforce a 20 MB limit and container magic-bytes validation (OGG, WAV, MP3, MP4/M4A, FLAC) (`ADR-0002`).
- Non-public API endpoints require `@tgwrapper/core` HMAC-SHA256 Telegram Mini App `initData` verification with unconditional dev-bypass rejection when `NODE_ENV === 'production'` (`ADR-0002`).

## 4. Data Flows & External Boundaries
- Inbound HTTP and Telegram webhook payloads (`apps/api/src/routes/b2b-transcribe.ts`, `apps/api/src/bot/handlers/voice.ts`) are validated at perimeter boundaries before analysis.
- Outbound Whisper / AI Coach calls employ explicit timeouts, bounded retries with Full Jitter, and circuit breakers.
- Zero secrets or unredacted customer PII in logs or storage snapshots; `X-Correlation-ID` traces requests across Fastify and services.

## 5. Active ADRs
- **[ADR-0001](.ai/adr/0001-sha256-audio-deduplication-and-ephemeral-buffer-policy.md)** (`apps/**`, `packages/**`, `services/**`): `SHA-256(audioBuffer + language + model)` transcription cache (7d TTL), 30s `AbortController` Whisper timeout with Full Jitter, and zero raw audio buffer retention.
- **[ADR-0002](.ai/adr/0002-perimeter-tma-auth-and-magic-bytes-audio-validation.md)** (`apps/api/src/middleware/tma-auth.ts`, `apps/api/src/bot/handlers/voice.ts`): Mandatory HMAC-SHA256 TMA auth verification with unconditional production dev-bypass ban, 20 MB file size cap, and magic-bytes inspection for audio formats (OGG, WAV, MP3, MP4/M4A, FLAC).
- **[ADR-0003](.ai/adr/0003-premium-paid-period-and-payment-checks.md)** (`apps/api/src/premium-plans.ts`, `apps/api/src/bot/handlers/**`, `services/sessions/src/**`): Premium ends at `users.paid_until`, evaluated on read; renewals extend from the later of now and the current end; one price table issues and checks invoices.
