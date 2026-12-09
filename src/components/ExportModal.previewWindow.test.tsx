// @vitest-environment jsdom
// The export dialog's preview keeps only the rows it can show in the document, and fits itself to
// the box the dialog has actually taken. Both are regression tests: the preview used to render the
// whole file (a thousand-line export meant tens of thousands of nodes) and to keep the height it
// measured before a phone's keyboard had finished moving the dialog.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SingleStringItem, TranslationProject } from '../types';
import { ExportModal } from './ExportModal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const project = (count: number, brokenAt = -1): TranslationProject => ({
  id: 'proj_big',
  name: 'Big',
  sourceFileName: 'strings.xml',
  sourceLang: 'en',
  targetLang: 'ar',
  targetLocaleName: 'Arabic',
  lastModified: 0,
  items: Array.from({ length: count }, (_, index): SingleStringItem => ({
    id: `str_${index}`,
    name: `key_${index}`,
    type: 'string',
    order: index,
    status: 'translated',
    source: index === brokenAt ? 'Hello %1$s' : `Value ${index}`,
    target: index === brokenAt ? 'مرحبا' : `قيمة ${index}`,
  })),
});

type Box = { top: number; left: number; width: number; height: number };
// The document has no layout engine, so every box the dialog measures is answered from here, keyed
// by the element's id. The numbers are a phone-sized dialog: an 883px dialog whose body is 721px,
// with the preview card inside it.
const boxes = new Map<string, Box>([
  ['export-preview-body', { top: 100, left: 0, width: 400, height: 721 }],
  ['export-preview-header-row', { top: 300, left: 20, width: 360, height: 18 }],
  ['export-preview-collapsed', { top: 320, left: 24, width: 352, height: 240 }],
]);
const sizes = new Map<string, { width: number; height: number }>([
  ['export-preview-body', { width: 400, height: 721 }],
  ['export-preview-collapsed', { width: 352, height: 240 }],
  ['export-preview-scroller', { width: 376, height: 665 }],
]);
// An explanation row measured at the given height; 0 means "not measured yet".
let noteHeight = 0;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: true, // reduced motion: the layer opens and closes without a transition
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  // No canvas in this environment, and no layout engine: answer both directly.
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const box = boxes.get(this.id) ?? { top: 0, left: 0, width: 0, height: 0 };
    return { ...box, bottom: box.top + box.height, right: box.left + box.width, x: box.left, y: box.top, toJSON: () => ({}) } as DOMRect;
  };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return sizes.get(this.id)?.width ?? 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return sizes.get(this.id)?.height ?? 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-collapsed-note') || this.hasAttribute('data-preview-note') ? noteHeight : 0;
    },
  });
  // The frame the dialog re-fits itself on runs inline, so a resize is observable in the same act().
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  }) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = (() => {}) as typeof window.cancelAnimationFrame;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  noteHeight = 0;
});

const renderDialog = (data: TranslationProject) => {
  act(() => {
    root.render(<ExportModal isOpen onClose={() => {}} project={data} />);
  });
};

const byId = (id: string) => document.getElementById(id);
const click = (id: string) => {
  const el = byId(id);
  expect(el, `#${id} should be in the document`).not.toBeNull();
  act(() => (el as HTMLButtonElement).click());
};
const rows = (panel: 'collapsed' | 'expanded') =>
  [...document.querySelectorAll<HTMLElement>(panel === 'collapsed' ? '[data-collapsed-line]' : '[data-preview-line]')].map((el) =>
    Number(panel === 'collapsed' ? el.dataset.collapsedLine : el.dataset.previewLine)
  );
const spacer = (panel: 'collapsed' | 'expanded', where: 'top' | 'bottom') => {
  const host = byId(panel === 'collapsed' ? 'export-preview-collapsed' : 'export-preview-scroller');
  return host?.querySelector<HTMLElement>(`[data-preview-spacer="${where}"]`) ?? null;
};
const scrollPanelTo = (panel: 'collapsed' | 'expanded', top: number) => {
  const el = byId(panel === 'collapsed' ? 'export-preview-collapsed' : 'export-preview-scroller') as HTMLDivElement;
  el.scrollTop = top;
  act(() => {
    el.dispatchEvent(new Event('scroll', { bubbles: false }));
  });
};

describe('the preview keeps only the rows it can show', () => {
  it('holds a two-thousand-line file to the visible slice and stands the rest up in spacers', () => {
    renderDialog(project(2000));

    const visible = rows('collapsed');
    // 240px of panel at 18px a line is 14 rows, plus the overscan on both sides.
    expect(visible.length).toBeLessThan(40);
    expect(visible.length).toBeGreaterThan(10);
    expect(visible[0]).toBe(0);
    expect(spacer('collapsed', 'bottom')).not.toBeNull();
    expect(spacer('collapsed', 'top')).toBeNull();
  });

  it('moves the window with the scroll position', () => {
    renderDialog(project(2000));
    scrollPanelTo('collapsed', 5000);

    const visible = rows('collapsed');
    expect(visible[0]).toBeGreaterThan(250);
    expect(visible[0]).toBeLessThan(300);
    expect(spacer('collapsed', 'top')).not.toBeNull();
    expect(spacer('collapsed', 'bottom')).not.toBeNull();
  });

  it('keeps a file shorter than the panel whole, with nothing to stand in for', () => {
    renderDialog(project(4));
    const visible = rows('collapsed');
    expect(visible.length).toBe(visible[visible.length - 1] + 1);
    expect(spacer('collapsed', 'bottom')).toBeNull();
    expect(spacer('collapsed', 'top')).toBeNull();
  });

  it('renders a one-line file and an empty project without falling over', () => {
    renderDialog(project(1));
    expect(rows('collapsed').length).toBeGreaterThan(0);

    renderDialog(project(0));
    expect(rows('collapsed').length).toBeGreaterThan(0);
    expect(byId('export-preview-collapsed')).not.toBeNull();
  });

  it('counts an explanation row taller than the panel in the row table', () => {
    noteHeight = 0;
    renderDialog(project(400, 2));
    const withoutNote = rows('collapsed').length;

    act(() => root.unmount());
    root = createRoot(host);
    noteHeight = 400;
    renderDialog(project(400, 2));
    const withNote = rows('collapsed').length;

    // A 400px explanation stands in for twenty-two code lines, so the same 240px of panel covers
    // fewer of them: the measured height is part of the table the window is cut from.
    expect(withNote).toBeLessThan(withoutNote);
    expect(withoutNote - withNote).toBeGreaterThan(5);
    expect(document.querySelector('[data-collapsed-note]')).not.toBeNull();
    // And scrolling past it still lands on the rows below it.
    scrollPanelTo('collapsed', 2000);
    expect(rows('collapsed')[0]).toBeGreaterThan(3);
  });
});

describe('the layer follows the box the dialog has', () => {
  const resizeBodyTo = (height: number) => {
    boxes.set('export-preview-body', { top: 100, left: 0, width: 400, height });
    sizes.set('export-preview-body', { width: 400, height });
    sizes.set('export-preview-scroller', { width: 376, height: height - 56 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
  };

  it('re-fits to the body after a keyboard-sized resize, both ways', () => {
    renderDialog(project(2000));
    click('export-preview-expand-btn');
    expect(byId('export-preview-overlay')?.style.height).toBe('721px');

    // The keyboard opens: the dialog is capped by the dynamic viewport, so its body shrinks.
    resizeBodyTo(326);
    expect(byId('export-preview-overlay')?.style.height).toBe('326px');

    // And it closes again.
    resizeBodyTo(721);
    expect(byId('export-preview-overlay')?.style.height).toBe('721px');
  });

  it('windows the layer from its new height, not the one it opened at', () => {
    renderDialog(project(2000));
    click('export-preview-expand-btn');
    const tall = rows('expanded').length;
    resizeBodyTo(326);
    expect(rows('expanded').length).toBeLessThan(tall);
  });

  it('carries the scroll position between the squeezed panel and the layer', () => {
    renderDialog(project(2000));
    scrollPanelTo('collapsed', 5000);
    const before = rows('collapsed')[0];
    expect(before).toBeGreaterThan(250);

    click('export-preview-expand-btn');
    expect((byId('export-preview-scroller') as HTMLDivElement).scrollTop).toBe(5000);
    expect(rows('expanded')[0]).toBe(before);

    click('export-preview-collapse-btn');
    expect((byId('export-preview-collapsed') as HTMLDivElement).scrollTop).toBe(5000);
    expect(rows('collapsed')[0]).toBe(before);
  });
});

describe('search in a windowed preview', () => {
  it('lands on the row of the hit, even when that row was not in the document', () => {
    renderDialog(project(2000));
    click('export-preview-expand-btn');
    click('export-preview-search-btn-expanded');

    const input = byId('export-preview-search-input') as HTMLInputElement;
    input.value = 'key_1500';
    click('export-preview-search-run');

    const current = document.querySelector('.preview-search-hit.is-current');
    expect(current).not.toBeNull();
    const row = Number(current?.closest<HTMLElement>('[data-preview-line]')?.dataset.previewLine);
    expect(row).toBeGreaterThan(1000);
    // The row it landed on is in the document because the panel scrolled to it, not because the
    // whole file is rendered.
    expect(rows('expanded')).toContain(row);
    expect(rows('expanded').length).toBeLessThan(40);
    expect((byId('export-preview-scroller') as HTMLDivElement).scrollTop).toBeGreaterThan(0);
  });
});
