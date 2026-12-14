# Architecture

A short map of the repo: where things are and where to put new things. For what the app does, see the [README](README.md) and the [guide](docs/GUIDE.md).

## "I want to change..." → "go to..."

| I want to change | Go to |
| --- | --- |
| The editor screen (edit one string, Suggest, undo) | `src/components/TranslationEditor.tsx`, state changes in `src/utils/editor/editorState.ts` |
| The strings list or the table view | `src/components/StringList.tsx`, `src/components/StringsListDrawer.tsx`, `src/components/TableView.tsx` |
| A quick filter (plurals, arrays, status) | `src/utils/qa/quickFilters.ts` (logic), `src/components/QuickFilters.tsx` (buttons) |
| A quality check (placeholders, ICU, end punctuation) | `src/utils/qa/` (`placeholderCheck.ts`, `icuSourceChecks.ts`, `endPunctuation.ts`), shown in `src/components/QaSection.tsx` |
| How `strings.xml` is read | `src/utils/xmlParser.ts` |
| How `strings.xml` is written (export) | `src/utils/xml/xmlExporter.ts` |
| Repair of a broken file on import | `src/utils/xml/xmlRepair.ts`, shown in `src/components/ImportModal.tsx` |
| Updating the source file and its diff | `src/utils/xml/sourceDiff.ts`, `src/components/UpdateSourceModal.tsx` |
| A translation provider (the browser side) | `src/utils/translation/` (`translatorEngines.ts`, `directProviders.ts`, `geminiDirect.ts`) |
| A translation provider (the server side) | `server/providers.ts` |
| The provider settings screen | `src/components/ProvidersPanel.tsx` and `src/components/providers/` |
| Batch translation and Suggest prefetch | `src/utils/translation/batchCore.ts`, `geminiBatch.ts`, `suggestPrefetch.ts` |
| The "External AI" copy and paste flow | `src/utils/translation/externalAi.ts`, `src/components/ExternalAiModal.tsx` |
| The daily API usage meter | `src/utils/translation/usageMeter.ts`, `src/components/UsagePanel.tsx` |
| The list of supported languages, multi-language ZIP | `src/utils/language/languages.ts`, `src/utils/language/multiLang.ts` |
| Saved projects, settings, saved keys | `src/utils/storage/storage.ts`, `src/utils/storage/filesStorage.ts` |
| Telling the user that a save failed | `src/utils/storage/storage.ts` (save health), `src/components/StorageWarning.tsx` |
| The keys whose loss is lost work | `src/utils/storage/storageKeys.ts` - a new work key must be added to `WORK_KEY_NAMES` or `WORK_KEY_PREFIXES` there, or a failed save of it stays silent |
| Saving or sharing a file | `src/utils/storage/saveFile.ts` |
| An interface text (English or Arabic) | `src/i18n/` (`uiStrings.ts` and the smaller `*Strings.ts` files) |
| A keyboard shortcut | `src/hooks/useGlobalShortcuts.ts`, `src/components/ShortcutsModal.tsx` |
| Fonts, theme, accent colors | `src/utils/ui/fonts.ts`, `src/utils/ui/theme.ts`, `src/components/FontPanel.tsx`, `src/components/Header.tsx` |
| Code that runs in both the browser and the server | `src/shared/` |
| The docs website | `docs/GUIDE.md` (the source), then `npm run docs` builds `docs/index.html`; images are in `docs/img/` |
| What CI runs | `.github/workflows/` |

## Top-level map

| Path | What it holds |
| --- | --- |
| `src/App.tsx`, `src/main.tsx` | App entry: `main.tsx` loads saved data before the first render, `App.tsx` wires the screens together |
| `src/components/` | React components (screens, modals, panels). `providers/` holds the provider settings pieces |
| `src/hooks/` | React hooks (shortcuts, Suggest, resizable and swappable columns, word prediction) |
| `src/utils/` | All non-React logic, split into folders by topic (see below) |
| `src/shared/` | Code used by both the browser and `server/`. Keep it free of browser-only and Node-only APIs |
| `src/i18n/` | Interface texts (English and Arabic) and the function that looks them up |
| `src/types.ts` | Shared TypeScript types |
| `src/test/fixtures/` | Sample files used by tests |
| `server.ts`, `server/` | The Express server for providers that need a server side call (keys are used for one request, not stored). Gemini is called from the browser, not from here |
| `e2e/` | Playwright end-to-end tests |
| `scripts/` | The docs site build (`build-docs.mjs`) and its tests |
| `docs/` | The documentation website sources and output (GitHub Pages) |
| `public/`, `assets/` | Static files and app icons |
| `.github/workflows/` | CI: tests, web and Android build, docs deploy, signed release |

## `src/utils/` layout

```
src/utils/
  debug.ts  glossary.ts  newlines.ts  pluralCategories.ts  xmlParser.ts   <- root: shared leaves
  editor/       editor state, direction, word prediction, bracket handling, scroll
  language/     language list, source language detection, multi-language ZIP
  qa/           quality checks, ICU checks and suggestions, quick filters, string order
  storage/      saved data, saved files, saving and sharing files
  translation/  translators, providers, batching, cache, usage meter, external AI
  ui/           theme and fonts
  xml/          export, import repair, source diff, text diff, sample data
```

Rules:

- **Root files are leaves.** A file in the root of `utils/` imports no folder. These are small helpers that several folders need.
- **Folders point one way.** Measured on main, the folder imports are:
  - `editor` → root, `language`, `storage`, `xml`
  - `language` → root, `storage`, `xml`
  - `qa` → root
  - `storage` → root
  - `translation` → root, `qa`, `storage`
  - `ui` → root, `storage`
  - `xml` → root, `qa`, `storage`

  There is no cycle. This list is a snapshot of the code today: when you add an import between two folders, update it. `npm run check:cycles` checks files, not folders, so check the folder direction yourself.
- **`xmlParser.ts` stays in the root on purpose.** `xml`, `qa`, `language`, `editor` and `translation` all import it. Moving it into `xml/` would make `xml` and `qa` import each other (`xml/xmlRepair.ts` uses `qa/placeholderCheck.ts`, and `placeholderCheck.ts` uses `xmlParser.ts`), which is a folder cycle.
- **Tests sit next to the file they test**, with the name `name.test.ts`. A test that covers several files lives in the folder of its main subject.

## Where do new files go?

1. React component: `src/components/`. React hook: `src/hooks/`.
2. Logic with no React: pick the `src/utils/` folder with the same topic. If a file is needed by three or more folders and imports none, it belongs in the `utils/` root.
3. Logic that the server also needs: `src/shared/`.
4. A test goes next to its source. A browser flow test goes in `e2e/`.
5. A docs image goes in `docs/img/`.

## Checks before a pull request

`npm run lint` (type check and ESLint), `npm run check:cycles`, `npm test`, and `npm run test:e2e`. CI runs the same four.
