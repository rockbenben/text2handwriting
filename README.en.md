# Text2Handwriting

> Turn plain text into realistic handwriting pages, fully offline in your browser.

[简体中文](README.md) · **English** · [繁體中文](docs/i18n/README.zh-Hant.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Español](docs/i18n/README.es.md) · [Français](docs/i18n/README.fr.md) · [Deutsch](docs/i18n/README.de.md) · [Português](docs/i18n/README.pt.md) · [Русский](docs/i18n/README.ru.md) · [Italiano](docs/i18n/README.it.md) · [العربية](docs/i18n/README.ar.md) · [हिन्दी](docs/i18n/README.hi.md) · [বাংলা](docs/i18n/README.bn.md) · [ไทย](docs/i18n/README.th.md) · [Türkçe](docs/i18n/README.tr.md) · [Tiếng Việt](docs/i18n/README.vi.md) · [Bahasa Indonesia](docs/i18n/README.id.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![365 Open Source Plan #039](https://img.shields.io/badge/365%20Open%20Source%20Plan-%23039-1f6feb)](https://github.com/rockbenben/365opensource)

[▶ Try it online](https://shouxie.newzone.top)

![UI Preview: paste text on the left, generate handwriting on the right](docs/images/hero-en.png)

Designed for handwriting homework, reading journals, meeting transcripts, and formal letters. Unlike generic handwriting tools that only swap font faces mechanically, Text2Handwriting applies seed-controlled pseudo-random perturbation to glyph size, rotation, baseline jitter, and ink density. It runs entirely within your browser with zero server uploads or account requirements.

## Support Matrix

| Dimension | Details |
|---|---|
| Environment | Modern desktop and mobile browsers, 100% client-side; narrow screens switch to a single-column editor/preview workspace (Chrome / Edge 103+ can enumerate all local fonts, Safari / Firefox use built-in detection) |
| Import formats | Paste text directly, or upload `.txt` / `.md` (strict UTF-8 validation with GB18030 fallback), `.docx` (client-side extraction) |
| Paper styles | 6 paper presets (ruled notebook, composition grid, blank A4, English four-line, kraft paper, dot grid), plus custom paper photo uploads with auto-fitting |
| Pen & realism | 4 physical pen physics (gel, fountain, pencil, ballpoint); ambient lighting diffuse, fold crease shadows, corner vignettes, and vintage ageing |
| Export options | Current page PNG / JPG, all pages ZIP archive, multi-page PDF, hidden iframe real-millimeter lossless printing (up to ~435 DPI) |
| Typesetting | 18 fully translated UI languages (Simplified Chinese, Traditional Chinese, English, Japanese, Korean, German, Spanish, French, Italian, Portuguese, Russian, Arabic, Hindi, Bengali, Indonesian, Thai, Vietnamese, Turkish); CJK punctuation avoidance rules, English word-wrap protection, Arabic bidirectional layout (BiDi RTL) with native cursive joining |
| Offline & sync | PWA offline shell installable on desktop and mobile; Web Locks cross-tab concurrency protection, 250ms debounced persistence, and unsaved changes alert |

## What It Does

- **Realistic handwriting**: Seed-controlled pseudo-random perturbation across glyph size, letter spacing, baseline drift, stroke width, ink bleed, and writing fatigue. Click "Shuffle" for a fresh layout, while the current seed stays saved locally so reloads reproduce the exact same page.
- **Smart typesetting & bidirectional text**: 18 languages fully localized out of the box; strict CJK line-start / line-end rules, first-line indent, pagination, and right-aligned signatures; word break prevention for Latin scripts; native cursive joining and paired punctuation protection for Arabic and RTL scripts.
- **Paper & photo textures**: Customizable line spacing and margins, square grid columns linkage; auto-fit photo uploads into page borders; realistic ambient lighting gradients, center creases, corner vignettes, and aged yellowing.
- **Any font**: 8 bundled open-source handwriting fonts (4 packaged offline + 4 loaded from Google Fonts); scan installed system fonts, type a local font name, or import local `.ttf` / `.otf` / `.woff` / `.woff2` font files (compatible with Calligraphr to use your own handwriting).
- **Realistic corrections**: 13 strikethrough styles (single-line, double-line, wavy, scribbled blocks) triggered by configurable probability; strike out wrong characters and write corrections above the line; the floating preview dock supports freehand pen arrows, sketches, and circles with an eraser and per-page clearing (margin guides appear automatically while dragging margins in the Paper panel).
- **Writing personas**: 4 one-click presets (neat top student, casual notes, rushed deadline, standard homework) that instantly adjust perturbation intensity, writing texture, and correction probability.

## Markup Syntax

Select text in the editor to insert tags from the bottom bar, or type inline markup directly to specify exact strikethroughs and highlights (markup takes precedence over random probability):

| Syntax | Rendered Effect |
|---|---|
| `~~wrong~~` or `[del]wrong[/del]` | Strike through text |
| `[del:correction]typo[/del]` | Strike through and write the correction above the line |
| `[u]highlight[/u]` | Wavy underline |
| `[circle]highlight[/circle]` | Circle around text (alias `[圈]…[/圈]`) |
| `[box]highlight[/box]` | Box around text (alias `[框]…[/框]`) |
| `[right]signature[/right]` | Right-align the whole line (alias `[靠右]…[/靠右]`) for signatures and dates |

## Quick Start

1. Open the [online demo](https://shouxie.newzone.top) or import a text file (`.txt` / `.docx` / `.md`).
2. Switch quick style looks from the top header, or open the "Customize" drawer on the right to pick full presets, paper styles, handwriting fonts, and writing personas, and adjust perturbation or photo lighting (on phones, use the "Edit / Preview" segmented buttons at the top to switch columns).
3. Click "Download PNG" ("Export PDF" for multi-page documents) in the top header, or open its dropdown to download high-resolution images (PNG / JPG), an all-pages ZIP, a multi-page PDF, or send directly to the printer.

## Limitations

- CJK and Latin typesetting use estimated glyph widths for sub-second pagination performance on 100+ page documents (Arabic bidirectional typesetting uses native Canvas font measurement); with handwritten fonts whose glyph metrics deviate significantly from standard ratios, line endings may slightly overshoot or undershoot.
- Browser printing prints the current page only; use PDF export to print the entire multi-page document.
- Safari below version 16 lacks `ctx.filter` support, meaning paper brightness and contrast adjustments have no effect there.
- The drawing layer is bound to page indices in memory; major text edits that re-paginate the document may cause strokes to shift across pages.
- Only 4 of the bundled fonts are packaged for offline use; the other 4 (Liu Jian Mao Cao, ZCOOL XiaoWei, Caveat, Kalam) load from Google Fonts at runtime and fall back to system fonts when offline.
- Locally imported `.ttf` / `.otf` / `.woff` / `.woff2` font files are kept only in the current session's memory and must be re-selected after a page refresh.

## Local Development

Requires Node.js **22.12+ / 24+ / 26+** (CI builds on Node 26):

```bash
npm install
npm run dev        # start local development server at http://localhost:5173/
npm test           # run Vitest unit test suite
npm run lint       # static code analysis (oxlint)
npm run build      # production build (tsc + vite)
```

The build output in `dist/` uses relative paths (`base: './'`) and can be hosted on GitHub Pages or any intranet web server. See [docs/development.md](docs/development.md) for chunk-splitting details, engine architecture, and adding new languages.

## License

- **Code**: MIT License, see [LICENSE](LICENSE)
- **Fonts**: Bundled fonts under `public/fonts/` are licensed under the SIL Open Font License (OFL), see [LICENSE-FONTS.md](LICENSE-FONTS.md)

This project is an independent implementation and has no affiliation with third-party handwriting tools.

## About the 365 Open Source Plan

Project **#039** of the [365 Open Source Plan](https://github.com/rockbenben/365opensource) — one person + AI, 300+ open-source projects in a year.

[Submit your idea →](https://365.aishort.top/) · [Discord](https://discord.gg/PZTQfJ4GjX) · [Telegram](https://t.me/aishort_top)
