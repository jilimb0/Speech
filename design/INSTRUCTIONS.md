# Design Tool Instructions — Speech

Copy and paste the prompt below into the **Additional instructions** field of your design tool (e.g., Stitch / Figma AI / v0):

---

Design for **Speech**, a Telegram Mini App (`@speech/web-miniapp`) for Russian/English voice filler-word analysis and AI speech coaching.

- **Theme Modes**: **Telegram-adaptive Light & Dark theme** driven by `--tg-theme-*` CSS variables (default light fallback: `#ffffff` bg, `#f1f1f1` secondary bg, `#000000` text, `#999999` hint, `#2481cc` button/link). Ensure all surfaces adapt cleanly to Telegram Dark Mode as well.
- **Attached Logos**: Use the attached `favicon.svg` and `icon-512.png` for the app header/splash identity.
- **Target Platform**: Telegram Mini App mobile viewport (`375x812`, `100dvh`, `overflow-x: hidden`), single-column native-feeling layout.
- **Key Screens**:
  1. **Session History**: List of recent voice analyses with fluency score badges (20–100), filler-per-minute rate, and duration.
  2. **Session Detail**: Fluency score hero, speech-rate indicator, highlighted transcript with filler-word pills (`"ну"`, `"как бы"`, `"типа"`), and coaching tips.
  3. **Progress Overview**: Fluency score & filler-rate trend chart across sessions.
- **Typography & Privacy**: Native system stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) with **zero external CDN fonts**.
- **Accessibility**: Maintain **WCAG AA** contrast in both Telegram Light and Dark palettes, and pair color-coded filler highlights with text/pill markers.
