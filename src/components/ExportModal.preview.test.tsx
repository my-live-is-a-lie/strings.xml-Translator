// @vitest-environment jsdom
// The export dialog's preview layers: which one Escape takes down, and what the dialog looks like
// when it is opened again. Both come from the dialog staying mounted while it is closed.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SingleStringItem, TranslationProject } from '../types';
import { UI_STRINGS } from '../i18n/uiStrings';
import { getActiveLanguage } from '../i18n/i18n';
import { ExportModal } from './ExportModal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const item: SingleStringItem = {
  id: 'str_hello',
  name: 'hello',
  type: 'string',
  order: 0,
  status: 'translated',
  source: 'Hello',
  target: 'مرحبا',
};

const project: TranslationProject = {
  id: 'proj_1',
  name: 'Demo',
  sourceFileName: 'strings.xml',
  sourceLang: 'en',
  targetLang: 'ar',
  targetLocaleName: 'Arabic',
  items: [item],
  lastModified: 0,
};

let host: HTMLDivElement;
let root: Root;
let onClose: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  // Reduced motion keeps the layer's opening and closing synchronous, so the assertions are about
  // which state the dialog is in and not about a transition finishing.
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
  onClose = vi.fn<() => void>();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (isOpen: boolean) => {
  act(() => {
    root.render(<ExportModal isOpen={isOpen} onClose={onClose} project={project} />);
  });
};

const byId = (id: string) => document.getElementById(id);
const click = (id: string) => {
  const el = byId(id);
  expect(el, `#${id} should be in the document`).not.toBeNull();
  act(() => (el as HTMLButtonElement).click());
};
const pressEscape = () => {
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
};
const expanded = () => byId('export-preview-expand-btn')?.getAttribute('aria-expanded') === 'true';

describe('Escape in the export dialog', () => {
  it('closes the search bar before the dialog, and leaves the dialog open', () => {
    render(true);
    click('export-preview-search-btn');
    expect(byId('export-preview-search-input')).not.toBeNull();

    pressEscape();

    expect(byId('export-preview-search-input')).toBeNull();
    expect(expanded()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('collapses the expanded preview before the dialog, and leaves the dialog open', () => {
    render(true);
    click('export-preview-expand-btn');
    expect(expanded()).toBe(true);

    pressEscape();

    expect(expanded()).toBe(false);
    expect(byId('export-preview-overlay')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes the dialog once there is no layer left to take', () => {
    render(true);
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('opening the export dialog again', () => {
  it('does not come back with the preview still expanded', () => {
    render(true);
    click('export-preview-expand-btn');
    expect(expanded()).toBe(true);

    render(false);
    render(true);

    expect(expanded()).toBe(false);
    expect(byId('export-preview-overlay')).toBeNull();
  });

  it('does not come back with the search bar still open or its term kept', () => {
    render(true);
    click('export-preview-search-btn');
    const input = byId('export-preview-search-input') as HTMLInputElement;
    input.value = 'name';
    click('export-preview-search-run');

    render(false);
    render(true);

    expect(byId('export-preview-search-input')).toBeNull();
    expect(byId('export-preview-search-pos')).toBeNull();
  });
});

describe('search feedback', () => {
  const runSearch = (term: string) => {
    render(true);
    click('export-preview-search-btn');
    (byId('export-preview-search-input') as HTMLInputElement).value = term;
    click('export-preview-search-run');
  };

  it("takes its placeholder from its own key, not the shared one", () => {
    render(true);
    click('export-preview-search-btn');
    const lang = getActiveLanguage() === 'ar' ? 'ar' : 'en';
    expect((byId('export-preview-search-input') as HTMLInputElement).placeholder).toBe(
      UI_STRINGS.search_in_preview_placeholder[lang]
    );
    // The shared key still fills the search fields in StringList and StringsListDrawer, so it keeps
    // the wording those two need.
    expect(UI_STRINGS.search_key_or_text[lang]).not.toBe(UI_STRINGS.search_in_preview_placeholder[lang]);
  });

  it('says there are no results instead of showing nothing', () => {
    runSearch('zzz-not-in-the-file');
    const counter = byId('export-preview-search-pos');
    expect(counter?.textContent).toContain('0/0');
    expect(counter?.getAttribute('role')).toBe('status');
  });

  it('counts the hits when there are some', () => {
    runSearch('name=');
    expect(byId('export-preview-search-pos')?.textContent).toMatch(/^1\/\d+$/);
    expect(document.querySelectorAll('[data-search-hit]').length).toBeGreaterThan(0);
  });

  it('does not mark every space for a term of spaces only', () => {
    runSearch('   ');
    expect(document.querySelectorAll('[data-search-hit]')).toHaveLength(0);
  });
});
