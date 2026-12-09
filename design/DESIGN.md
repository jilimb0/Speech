---
version: "alpha"
name: "Speech"
description: "Russian/English filler-word detector and AI speech coach Telegram Mini App with fluency scoring, speech-rate analytics, and session history."
colors:
  telegramThemeDefaults:
    bg: "#ffffff"
    secondaryBg: "#f1f1f1"
    text: "#000000"
    hint: "#999999"
    link: "#2481cc"
    button: "#2481cc"
    buttonText: "#ffffff"
  semantic:
    scoreHigh: "#16a34a"
    scoreMid: "#d97706"
    scoreLow: "#dc2626"
typography:
  fontSans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
  scale:
    caption: "12px"
    body: "15px"
    title: "18px"
    scoreHero: "40px"
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  full: "9999px"
spacing:
  unit: "4px"
  containerPadding: "16px"
  cardGap: "12px"
components:
  - "Fluency Score Gauge (20-100)"
  - "Session History Card"
  - "Filler Word Breakdown Pill"
  - "Transcript Highlight View"
  - "Telegram MainButton / BackButton"
---

## Overview
Speech is a Telegram Mini App (`@speech/web-miniapp`) for voice filler-word analysis and AI speech coaching. Users send voice notes to the Telegram bot, which transcribes audio via Whisper and scores fluency (20–100 scale). The Mini App adapts natively to the host Telegram client's light/dark palette via `--tg-theme-*` CSS custom properties and Tailwind `tg.*` color tokens.

## Colors
- **Host-Adaptive Telegram Tokens**:
  - `--tg-theme-bg-color` (`bg-tg-bg`, default `#ffffff`)
  - `--tg-theme-secondary-bg-color` (`bg-tg-secondary`, default `#f1f1f1`)
  - `--tg-theme-text-color` (`text-tg-text`, default `#000000`)
  - `--tg-theme-hint-color` (`text-tg-hint`, default `#999999`)
  - `--tg-theme-link-color` (`text-tg-link`, default `#2481cc`)
  - `--tg-theme-button-color` (`bg-tg-button`, default `#2481cc`)
  - `--tg-theme-button-text-color` (`text-tg-button-text`, default `#ffffff`)
- **Semantic Scoring**: High fluency (`80–100`), moderate (`50–79`), and needs-work (`20–49`) indicators use high-contrast green, amber, and red accents against both light and dark Telegram backgrounds.

## Typography
- **Font Family**: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` — native OS font stack matching Telegram iOS/Android/Desktop clients with zero external CDN requests.
- **Hierarchy**: Bold numeric display for fluency score (`0–100`) and filler-per-minute rate (`fpm`); readable `15px`–`16px` body text for transcript excerpts and coaching feedback.

## Layout
- **Viewport**: `min-height: 100dvh`, `overflow-x: hidden` inside `#root`.
- **Single-Column Mobile Flow**: `16px` horizontal padding, `12px` vertical card rhythm, optimized for Telegram Mini App bottom-sheet and full-height drawers (`360px–430px` width).

## Elevation & Depth
- **Flat Native Telegram Surface**: Uses `--tg-theme-secondary-bg-color` cards on `--tg-theme-bg-color` canvas (or vice versa) with subtle hairline borders rather than heavy drop shadows, preserving native Telegram UI harmony.

## Shapes
- **Cards & Sections**: `12px`–`16px` rounded corners (`rounded-xl` / `rounded-2xl`).
- **Filler Word Chips & Badges**: `9999px` pill radius (`rounded-full`) for detected filler words (`"ну"`, `"как бы"`, `"типа"`).

## Components
- **Fluency Score Card**: Displays 0–100 score (floor 20, ceiling 100), speech rate (words/min), and dominant filler warning (`>60%`).
- **Session History List**: Chronological list of analyzed voice messages with timestamp, duration, score badge, and filler count.
- **Session Detail & Transcript**: Full transcript with inline highlighted filler-word chips and actionable AI coach recommendations.
- **Progress View**: Multi-session trend of fluency score and filler-per-minute reduction over time.

## Do's and Don'ts
- **Do** bind all backgrounds, text, links, and primary buttons to `--tg-theme-*` (`tg.*` Tailwind utilities) so Telegram's light and dark themes work automatically.
- **Do** highlight filler words clearly without relying on color alone (use pills, underlines, or count badges for WCAG AA accessibility).
- **Don't** hardcode `#ffffff` or `#000000` in components instead of `bg-tg-bg` / `text-tg-text`.
- **Don't** load external CDN fonts or embed raw audio players that imply persistent audio storage.
