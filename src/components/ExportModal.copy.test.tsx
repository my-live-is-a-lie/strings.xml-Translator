// @vitest-environment jsdom
// Copying the XML is the reader's own action on what is already on screen, so it works with the
// warnings still unacknowledged. Download and share are the ones that leave the app, and they stay
// behind the acknowledgement.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranslationProject } from '../types';
import { UI_STRINGS } from '../i18n/uiStrings';
import { getActiveLanguage } from '../i18n/i18n';
import { ExportModal } from './ExportModal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { copySpy, saveSpy, shareSpy } = vi.hoisted(() => ({
  copySpy: vi.fn(),
  saveSpy: vi.fn(),
  shareSpy: vi.fn(),
}));

vi.mock('../utils/storage/storage', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, copyTextToClipboard: (text: string) => copySpy(text) };
});

vi.mock('../utils/storage/saveFile', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    saveToDevice: (...args: unknown[]) => saveSpy(...args),
    shareFile: (...args: unknown[]) => shareSpy(...args),
  };
});

// One string whose placeholder is missing from its translation: a blocking warning, so the dialog
// opens with the acknowledgement still unticked. The second string is clean.
const project: TranslationProject = {
  id: 'proj_copy',
  name: 'Copy',
  sourceFileName: 'strings.xml',
  sourceLang: 'en',
  targetLang: 'ar',
  targetLocaleName: 'Arabic',
  lastModified: 0,
  items: [
    {
      id: 'str_broken',
      name: 'broken',
      type: 'string',
      order: 0,
      status: 'translated',
      source: 'Hello %1$s',
      target: 'مرحبا',
    },
    {
      id: 'str_ok',
      name: 'ok',
      type: 'string',
      order: 1,
      status: 'translated',
      source: 'Bye',
      target: 'وداعا',
    },
  ],
};

// The same project plus one string-array: the only thing the fallback line needs to show itself.
const projectWithArray: TranslationProject = {
  ...project,
  id: 'proj_array',
  name: 'Array',
  items: [
    ...project.items,
    {
      id: 'arr_planets',
      name: 'planets',
      type: 'array',
      order: 2,
      status: 'untranslated',
      items: [
        { index: 0, source: 'Mercury', target: '' },
        { index: 1, source: 'Venus', target: '' },
      ],
    },
  ],
};

const lang = () => (getActiveLanguage() === 'ar' ? 'ar' : 'en');

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  copySpy.mockReset();
  copySpy.mockResolvedValue(true);
  saveSpy.mockReset();
  saveSpy.mockResolvedValue('download');
  shareSpy.mockReset();
  shareSpy.mockResolvedValue('shared');
  // Reduced motion keeps the preview's expand and collapse synchronous.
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

const renderOpen = () => renderProject(project);

const byId = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
const byIdInput = (id: string) => document.getElementById(id) as HTMLInputElement | null;
const click = async (el: HTMLElement | null, name: string) => {
  expect(el, `${name} should be in the document`).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
  });
};
const copyIconLabel = () => UI_STRINGS.copy_raw_xml[lang()];
// Saving builds a zip first, so the write happens a few promises after the click. Waiting a fixed 50 ms was a
// guess at how long that takes, and it lost under load: poll the spy instead, so the test waits for the
// outcome it is about rather than for the clock.
const waitForCall = async (spy: { mock: { calls: unknown[][] } }, what: string, timeoutMs = 3000) => {
  const started = Date.now();
  while (spy.mock.calls.length === 0) {
    if (Date.now() - started > timeoutMs) throw new Error(`${what} was never called`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
};
// Waiting for the first call only proves the first call happened. A handler that runs twice (a double click,
// a re-run) would land its second call after that wait, so the count is checked after a short settle.
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

describe('copying the export', () => {
  it('copies the whole XML while the warnings are still unacknowledged', async () => {
    renderOpen();
    const ack = byId('export-allow-broken') as unknown as HTMLInputElement | null;
    expect(ack, 'the dialog should open on a blocking warning').not.toBeNull();
    expect(ack?.checked).toBe(false);

    const copy = byId('export-copy-btn');
    expect(copy?.disabled, 'the copy button must not wait for the acknowledgement').toBe(false);
    await click(copy, '#export-copy-btn');

    expect(copySpy).toHaveBeenCalledTimes(1);
    const xml = copySpy.mock.calls[0][0] as string;
    // The whole file, not the filtered view: both strings and the closing tag.
    expect(xml).toContain('name="broken"');
    expect(xml).toContain('name="ok"');
    expect(xml).toContain('وداعا');
    expect(xml.trimEnd().endsWith('</resources>')).toBe(true);
    // And the tick that says it happened.
    expect(copy?.textContent).toContain(UI_STRINGS.copied_2[lang()]);
  });

  it('copies from the copy icons inside the preview strips too', async () => {
    renderOpen();
    // The icons carry the copy label, so they are found the way a screen reader names them.
    expect(byId('export-preview-copy-btn')?.getAttribute('aria-label')).toBe(copyIconLabel());
    expect(byId('export-preview-copy-btn-expanded')).toBeNull();

    await click(byId('export-preview-expand-btn'), '#export-preview-expand-btn');
    const collapsed = byId('export-preview-copy-btn');
    const expanded = byId('export-preview-copy-btn-expanded');
    expect(collapsed, 'the collapsed panel keeps its icon').not.toBeNull();
    expect(expanded, 'the expanded preview has its own icon').not.toBeNull();
    expect(expanded?.getAttribute('aria-label')).toBe(copyIconLabel());

    await click(collapsed, 'collapsed preview copy icon');
    await click(expanded, 'expanded preview copy icon');

    expect(copySpy).toHaveBeenCalledTimes(2);
    const [first, second] = copySpy.mock.calls.map((call) => call[0] as string);
    expect(first).toBe(second);
    expect(first.trimEnd().endsWith('</resources>')).toBe(true);
    expect(first).toContain('name="ok"');
  });

  it('shows no tick when the clipboard refused the copy', async () => {
    copySpy.mockResolvedValue(false);
    renderOpen();
    const copy = byId('export-copy-btn');
    await click(copy, '#export-copy-btn');
    expect(copySpy).toHaveBeenCalledTimes(1);
    expect(copy?.textContent).toContain(UI_STRINGS.copy_xml[lang()]);
    expect(copy?.textContent).not.toContain(UI_STRINGS.copied_2[lang()]);
  });
});

// The line under the fallback option says that an array keeps every item even with the fallback off, so it
// earns its space only while that option is off and the project actually holds an array.
describe('the line under the fallback option', () => {
  const line = () => UI_STRINGS.array_keeps_items_without_fallback[lang()];
  const showsLine = () => (document.body.textContent ?? '').includes(line());

  it('shows the line when the fallback is off and the project has a string-array', async () => {
    renderProject(projectWithArray);
    const toggle = byIdInput('export-fallback-toggle');
    expect(toggle, 'the fallback option should be in the dialog').not.toBeNull();
    expect(toggle?.checked, 'the fallback is on by default').toBe(true);

    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.checked).toBe(false);
    expect(showsLine()).toBe(true);
  });

  it('hides the line while the fallback is on', () => {
    renderProject(projectWithArray);
    expect(showsLine()).toBe(false);
  });

  it('hides the line when the project has no string-array', async () => {
    renderOpen();
    const toggle = byIdInput('export-fallback-toggle');
    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.checked).toBe(false);
    expect(showsLine()).toBe(false);
  });
});

describe('saving the export', () => {
  it('still holds download and share until the warnings are acknowledged', async () => {
    renderOpen();
    const save = byId('export-save-btn');
    const share = byId('export-share-btn');
    expect(save?.disabled, 'download must stay blocked').toBe(true);
    expect(share?.disabled, 'share must stay blocked').toBe(true);

    await act(async () => {
      save?.click();
      share?.click();
    });
    expect(saveSpy).not.toHaveBeenCalled();
    expect(shareSpy).not.toHaveBeenCalled();

    await click(byId('export-allow-broken') as unknown as HTMLElement, '#export-allow-broken');
    expect(save?.disabled).toBe(false);
    expect(share?.disabled).toBe(false);

    await click(save, '#export-save-btn');
    await waitForCall(saveSpy, 'the download');
    await settle();
    expect(saveSpy).toHaveBeenCalledTimes(1);
    await click(share, '#export-share-btn');
    await waitForCall(shareSpy, 'the share sheet');
    await settle();
    expect(shareSpy).toHaveBeenCalledTimes(1);
  });
});
