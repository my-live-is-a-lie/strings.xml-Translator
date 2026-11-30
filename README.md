<div align="center">

<img src="docs/icon.svg" alt="XML Translator icon" width="120" height="120" />

# XML Translator

<a href="https://github.com/my-live-is-a-lie/strings.xml-translator/releases/latest"><img src="https://img.shields.io/github/downloads/my-live-is-a-lie/strings.xml-translator/total?style=flat-square&logo=android&logoColor=white&label=Downloads&color=1eb996" alt="Downloads" width="150" /></a>
<br />
<a href="https://github.com/my-live-is-a-lie/strings.xml-translator/releases/latest"><img src="https://img.shields.io/github/v/release/my-live-is-a-lie/strings.xml-translator?style=flat-square&label=Release&color=119eff&include_prereleases" alt="Latest release" width="133" /></a>
<br />
<a href="https://xml-translator.is-a.dev/"><img src="https://img.shields.io/badge/Website-Read%20the%20guide-1eb996?style=flat-square&logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJ3aGl0ZSIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiPjxjaXJjbGUgY3g9IjEyIiBjeT0iMTIiIHI9IjEwIi8%2BPHBhdGggZD0iTTIgMTJoMjBNMTIgMmExNSAxNSAwIDAgMSAwIDIwTTEyIDJhMTUgMTUgMCAwIDAgMCAyMCIvPjwvc3ZnPg%3D%3D" alt="Website" width="178" /></a>

**Translate Android `strings.xml` files faster, safer and in your own language.**

A focused editor for Android localization — with machine translation and built-in quality checks — as a web app and a native Android app.

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue?style=flat-square)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Web%20%7C%20Android-1eb996?style=flat-square)
![React](https://img.shields.io/badge/React-19-20232a?style=flat-square&logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646cff?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06b6d4?style=flat-square&logo=tailwindcss&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor-119eff?style=flat-square&logo=capacitor&logoColor=white)

</div>

<br />

<table align="center">
  <tr>
    <td width="33%"><img src="docs/img/editor-full.jpg" alt="Translation editor" width="100%" /></td>
    <td width="33%"><img src="docs/img/strings-list.jpg" alt="Strings list with QA checks" width="100%" /></td>
    <td width="33%"><img src="docs/img/table.jpg" alt="Table view" width="100%" /></td>
  </tr>
</table>

## Overview

XML Translator takes the `strings.xml` of an Android app, shows every string next to its source text, and helps you translate it — by hand, with a built-in glossary, or with the machine-translation provider of your choice. It checks your work as you go, so placeholders and markup survive translation, and exports a clean `strings.xml` that keeps the original structure and formatting.

It was built for translators who work from a phone as comfortably as from a desktop.

## Features

### Translation workflow
- **Focused editor** – source and translation side by side, with *Save & Continue*, *Skip*, *Suggest*, undo/redo and per-string history.
- **Strings list & table view** – jump to any string, select in bulk, sort by length, and filter by *Untranslated*, *Done* or *Review*.
- **Every resource type** – `<string>`, `<plurals>` and `<string-array>`, including language-specific plural forms.
- **Update source file** – import a newer English file and see exactly what was added, changed or removed.
- **30+ target languages** plus any custom Android locale code.
- **Your own interface language** – download the app's text as a `strings.xml`, have it translated, and upload it. Missing texts safely fall back to English.
- **Multiple projects** – keep several files side by side and switch between them instantly; progress is saved automatically.

### Machine translation, your way
- Bring your own key for **Gemini, OpenAI GPT, DeepL, Google Cloud Translate, Microsoft Azure Translator, Yandex, Lara Translate** or **LibreTranslate**.
- **Auto-detect provider** from the key you paste.
- **Offline Android glossary** for instant, consistent translations of common UI terms before any provider is called.
- **Multi-language ZIP** – translate untranslated strings into several languages at once and download one `values-xx` folder per language.
- Keys stay on your device and are only forwarded to the provider you choose.

### Quality checks
- **QA checks** for missing or altered placeholders (`%1$s`, `%d`, …), broken HTML tags, and ICU MessageFormat blocks with a missing `other`, a changed `select` key or a plural category the target language needs.
- **Import checks** – on import, an Import Report lists what was fixed, what needs a look, and any entry left out (for example an ICU block with unbalanced braces, an unclosed ICU quote or a misspelled `plural`/`select`). A translation file you add is checked too, as review notes only.
- **Smart typing helpers** – next-word prediction, optional auto-correct, and a double-space shortcut that closes open brackets and quotes (`( " ' ﴿ …`).
- **Quick-insert bar** for special characters and Unicode direction marks (RLM, LRM, ZWJ, NBS, …) that adapts to what you use most.
- Per-string **RTL / LTR** switch for mixed-direction text.

## Screenshots

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/img/settings-full.jpg" width="100%" /><br /><sub><b>Settings & export</b></sub></td>
    <td align="center" width="33%"><img src="docs/img/providers-full.jpg" width="100%" /><br /><sub><b>Translation providers</b></sub></td>
    <td align="center" width="33%"><img src="docs/img/target-language.jpg" width="100%" /><br /><sub><b>Target language</b></sub></td>
  </tr>
  <tr>
    <td align="center" width="33%"><img src="docs/img/multi-language-zip.jpg" width="100%" /><br /><sub><b>Multi-language ZIP</b></sub></td>
    <td align="center" width="33%"><img src="docs/img/projects.jpg" width="100%" /><br /><sub><b>Projects</b></sub></td>
    <td align="center" width="33%"><img src="docs/img/strings-list.jpg" width="100%" /><br /><sub><b>Strings list & QA</b></sub></td>
  </tr>
</table>

## Built for mobile
- Native **Android app** (Capacitor) and an installable **PWA**.
- Touch-first UI: drag-to-resize action buttons, collapsing headers, lazy-loaded lists that stay smooth with thousands of strings.
- Three themes: **Day**, **Night** and **Black Hole**.

## Getting started

Requires **Node.js 22+**.

```bash
git clone https://github.com/my-live-is-a-lie/strings.xml-translator.git
cd strings.xml-translator
npm install
npm run dev        # http://localhost:3000
```

| Command | Description |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Production build into `dist/` |
| `npm start` | Serve the production build |
| `npm run lint` | Type-check and lint |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests (Playwright) |

Copy `.env.example` to `.env` for optional server settings. API keys are entered inside the app and are never stored on the server.

### Android

```bash
npm run build
npx cap add android   # first time only
npx cap sync android
npx cap open android
```

Continuous integration builds a debug APK on every push. See [RELEASE.md](RELEASE.md) for signed release builds.

The full user guide is available as a [documentation website](https://xml-translator.is-a.dev/).

## Tech stack

**React** · **TypeScript** · **Vite** · **Tailwind CSS** · **Capacitor** · **Express** · **Vitest** · **Playwright**

## Contributing

Issues and pull requests are welcome. Please run `npm run lint` and `npm test` before submitting. [ARCHITECTURE.md](ARCHITECTURE.md) is a short map of where things are in the code.

## License

Distributed under the **GNU General Public License v3.0**. See [LICENSE](LICENSE) for the full text.

---

<div align="center">
  <sub>Made with care for translators everywhere.</sub>
</div>
