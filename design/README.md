# `design/` — Speech Design Kit

Краткая шпаргалка по слотам дизайн-инструмента (RU / EN).

## Маппинг файлов / Tool Slot Mapping

| Файл / Папка | Назначение / Slot |
|---|---|
| `DESIGN.md` | Главная спецификация (YAML front matter + 8 канонических секций) / Primary design system spec |
| `INSTRUCTIONS.md` | Промпт для поля **Additional instructions** / Copy-paste prompt for Additional instructions |
| `assets/logos/` | Логотипы и иконки для загрузки в Brand Assets / Brand logos & app icons |
| `assets/fonts/` | Локальные шрифты (используется системный стек) / Local fonts (system stack used) |
| `assets/code/` | Исходный CSS с токенами Telegram Mini App (`index.css`) / Reference CSS tokens |
| `figma/` | Экспорты и макеты Figma / Figma exports & snapshots |

## Инвентарь `design/assets/`

- `assets/code/index.css` — скопирован из `apps/web-miniapp/src/index.css` (переменные `--tg-theme-*`, `@ui-construction-library/core/styles`, базовый layout `100dvh`).
- `assets/logos/favicon.svg` — векторная иконка из `apps/web-miniapp/public/favicon.svg`.
- `assets/logos/icon-512.png` — иконка 512×512 из `apps/web-miniapp/public/icon-512.png`.
- `assets/fonts/.gitkeep` — пустая папка (используется системный стек).
