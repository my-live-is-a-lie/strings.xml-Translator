// @vitest-environment jsdom
// The fallback option has to show what the export actually does. With the "untranslated" filter on and
// nothing translated, the export always carries the source text (an empty file would be useless), so the
// checkbox reads as on and locked, and the line about string-arrays stays out of the way.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranslationProject } from '../types';
import { UI_STRINGS } from '../i18n/uiStrings';
import { getActiveLanguage } from '../i18n/i18n';
import { ExportModal } from './ExportModal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const lang = () => (getActiveLanguage() === 'ar' ? 'ar' : 'en');

const arrayItem = {
  id: 'arr_planets',
  name: 'planets',
  type: 'array' as const,
  order: 2,
  status: 'untranslated' as const,
  items: [
    { index: 0, source: 'Mercury', target: '' },
    { index: 1, source: 'Venus', target: '' },
  ],
};

// Nothing translated: the "untranslated" filter then leaves every item, so the export has to fall back.
const allUntranslated: TranslationProject = {
  id: 'proj_all_untranslated',
  name: 'All untranslated',
  sourceFileName: 'strings.xml',
  sourceLang: 'en',
  targetLang: 'ar',
  targetLocaleName: 'Arabic',
  lastModified: 0,
  items: [
    {
      id: 'str_hello',
      name: 'hello',
      type: 'string',
      order: 0,
      status: 'untranslated',
      source: 'Hello',
      target: '',
    },
    arrayItem,
  ],
};

// One translated string, so the untranslated filter leaves something out and nothing is forced.
const mixed: TranslationProject = {
  ...allUntranslated,
  id: 'proj_mixed',
  name: 'Mixed',
  items: [
    {
      id: 'str_ok',
      name: 'ok',
      type: 'string',
      order: 0,
      status: 'translated',
      source: 'Bye',
      target: 'وداعا',
    },
    {
      id: 'str_hello',
      name: 'hello',
      type: 'string',
      order: 1,
      status: 'untranslated',
      source: 'Hello',
      target: '',
    },
    arrayItem,
  ],
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const renderProject = (p: TranslationProject) => {
  act(() => {
    root.render(<ExportModal isOpen onClose={vi.fn()} project={p} />);
  });
};

const byId = (id: string) => document.getElementById(id);
const fallbackToggle = () => byId('export-fallback-toggle') as HTMLInputElement | null;
const forcedLine = () => byId('export-fallback-forced');
const arrayLine = () => byId('export-array-keeps-items');
const click = async (el: Element | null, name: string) => {
  expect(el, `${name} should be in the document`).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
  });
};
/** The filter chips carry their label and count, so they are found the way they read on screen. */
const chip = (label: string) =>
  Array.from(document.querySelectorAll('button')).find((b) =>
    (b.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(label)
  ) ?? null;

describe('the fallback option reflects the export', () => {
  it('locks the checkbox on when the untranslated filter forces the fallback', async () => {
    renderProject(allUntranslated);
    const toggle = fallbackToggle();
    expect(toggle, 'the fallback checkbox should be in the dialog').not.toBeNull();
    expect(toggle?.checked).toBe(true);
    expect(toggle?.disabled).toBe(false);

    await click(toggle, 'fallback checkbox');
    expect(fallbackToggle()?.checked, 'the option starts off when the person unticks it').toBe(false);
    expect(forcedLine(), 'nothing is forced yet').toBeNull();

    await click(chip(UI_STRINGS.untranslated[lang()]), 'untranslated chip');
    expect(fallbackToggle()?.checked, 'the export now carries the source text, so the box reads on').toBe(true);
    expect(fallbackToggle()?.getAttribute('aria-disabled'), 'and it cannot be turned off in this state').toBe('true');
    // Clicking it does nothing: the value stays what the export runs.
    await click(fallbackToggle(), 'locked fallback checkbox');
    expect(fallbackToggle()?.checked).toBe(true);
    expect(forcedLine()?.textContent).toBe(UI_STRINGS.fallback_forced_by_untranslated_filter[lang()]);
    expect(fallbackToggle()?.getAttribute('aria-describedby')).toBe('export-fallback-forced');
  });

  it('keeps the array line with the effective value, not the stored one', async () => {
    // Stored off and nothing forced: the array line belongs there.
    renderProject(mixed);
    await click(fallbackToggle(), 'fallback checkbox');
    expect(fallbackToggle()?.checked).toBe(false);
    expect(arrayLine()?.textContent).toBe(UI_STRINGS.array_keeps_items_without_fallback[lang()]);

    // Stored off but forced by the filter: the line would contradict what runs, so it goes.
    await click(chip(UI_STRINGS.untranslated[lang()]), 'untranslated chip');
    expect(fallbackToggle()?.checked).toBe(true);
    expect(fallbackToggle()?.getAttribute('aria-disabled')).toBe('true');
    expect(arrayLine(), 'the array line must not claim the fallback is off').toBeNull();
    expect(forcedLine()?.textContent).toBe(UI_STRINGS.fallback_forced_by_untranslated_filter[lang()]);
  });

  it('goes back to a plain unticked box when the filter stops forcing it', async () => {
    renderProject(mixed);
    await click(fallbackToggle(), 'fallback checkbox');
    await click(chip(UI_STRINGS.untranslated[lang()]), 'untranslated chip');
    expect(fallbackToggle()?.getAttribute('aria-disabled')).toBe('true');

    // The translated filter leaves only translated strings: nothing is forced any more.
    await click(chip(UI_STRINGS.translated[lang()]), 'translated chip');
    expect(fallbackToggle()?.checked, 'the stored value is still off').toBe(false);
    expect(fallbackToggle()?.getAttribute('aria-disabled')).toBeNull();
    expect(forcedLine()).toBeNull();
    expect(arrayLine()?.textContent).toBe(UI_STRINGS.array_keeps_items_without_fallback[lang()]);
  });
});
