// @vitest-environment jsdom
// The export dialog's preview keeps only the rows it can show in the document, and fits itself to
// the box the dialog has actually taken. Both are regression tests: the preview used to render the
// whole file (a thousand-line export meant tens of thousands of nodes) and to keep the height it
// measured before a phone's keyboard had finished moving the dialog.
import { act, Profiler } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SingleStringItem, TranslationProject } from '../types';
import { ExportModal } from './ExportModal';
import { PREVIEW_OVERSCAN } from '../utils/xml/previewWindow';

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

// A file of very short lines: the case where counting characters instead of checking the selection's
// range went wrong, because the number column is drawn but is not what the reader selects.
const tinyProject = (count: number): TranslationProject => ({
  ...project(count),
  id: 'proj_tiny',
  name: 'Tiny',
  items: Array.from({ length: count }, (_, index): SingleStringItem => ({
    id: `tiny_${index}`,
    name: `a${index}`,
    type: 'string',
    order: index,
    status: 'translated',
    source: 'x',
    target: 'ي',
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
const initialBoxes = new Map(boxes);
const initialSizes = new Map(sizes);
// An explanation row measured at the given height; 0 means "not measured yet".
let noteHeight = 0;
// Where an explanation row sits on screen: below the top of the panels unless a test says otherwise.
let noteTop = 1000;

// Frames run when the test says so, the way a browser's do: after the event that asked for them,
// never inside it. A frame that ran inline would hide every bug that depends on the order.
let frames: Array<[number, FrameRequestCallback]> = [];
let frameId = 0;
const flushFrames = () => {
  act(() => {
    // A frame may ask for the next one; run until none is left.
    for (let guard = 0; guard < 20 && frames.length > 0; guard++) {
      const batch = frames;
      frames = [];
      batch.forEach(([, cb]) => cb(0));
    }
  });
};

// The dialog observes its panels; the test reports a change of box when it chooses to.
type FakeObserver = { callback: ResizeObserverCallback; targets: Element[] };
let observers: FakeObserver[] = [];
const reportResize = () => {
  act(() => {
    for (const o of observers) o.callback(o.targets.map((target) => ({ target }) as ResizeObserverEntry), {} as ResizeObserver);
  });
  flushFrames();
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  boxes.clear();
  initialBoxes.forEach((v, k) => boxes.set(k, { ...v }));
  sizes.clear();
  initialSizes.forEach((v, k) => sizes.set(k, { ...v }));
  frames = [];
  observers = [];
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    private entry: FakeObserver;
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, targets: [] };
      observers.push(this.entry);
    }
    observe(target: Element) {
      this.entry.targets.push(target);
    }
    unobserve() {}
    disconnect() {
      observers = observers.filter((o) => o !== this.entry);
    }
  };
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
    const isNote = this.hasAttribute('data-collapsed-note') || this.hasAttribute('data-preview-note');
    const box = isNote
      ? { top: noteTop, left: 0, width: 300, height: noteHeight }
      : (boxes.get(this.id) ?? { top: 0, left: 0, width: 0, height: 0 });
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
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    frames.push([++frameId, cb]);
    return frameId;
  }) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = ((id: number) => {
    frames = frames.filter(([queued]) => queued !== id);
  }) as typeof window.cancelAnimationFrame;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  noteHeight = 0;
  noteTop = 1000;
});

const renderDialog = (data: TranslationProject) => {
  act(() => {
    root.render(<ExportModal isOpen onClose={() => {}} project={data} />);
  });
  flushFrames();
};

const byId = (id: string) => document.getElementById(id);
const click = (id: string) => {
  const el = byId(id);
  expect(el, `#${id} should be in the document`).not.toBeNull();
  act(() => (el as HTMLButtonElement).click());
  flushFrames();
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
  flushFrames();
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
    flushFrames();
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

  it('reads the box a frame after the resize event, not the one the event found', () => {
    renderDialog(project(2000));
    click('export-preview-expand-btn');
    expect(byId('export-preview-overlay')?.style.height).toBe('721px');

    // The soft keyboard raises `resize` while the dialog still has its old box; the box it ends up
    // with lands afterwards. Reading inside the event (what the dialog used to do) keeps 721.
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    boxes.set('export-preview-body', { top: 100, left: 0, width: 400, height: 326 });
    sizes.set('export-preview-body', { width: 400, height: 326 });
    sizes.set('export-preview-scroller', { width: 376, height: 270 });
    flushFrames();

    expect(byId('export-preview-overlay')?.style.height).toBe('326px');
  });

  it('re-fits when only the box changes and no window event comes at all', () => {
    renderDialog(project(2000));
    click('export-preview-expand-btn');
    expect(observers.length).toBeGreaterThan(0);

    boxes.set('export-preview-body', { top: 100, left: 0, width: 400, height: 326 });
    sizes.set('export-preview-body', { width: 400, height: 326 });
    sizes.set('export-preview-scroller', { width: 376, height: 270 });
    reportResize();

    expect(byId('export-preview-overlay')?.style.height).toBe('326px');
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
    // The 665px panel holds under 40 lines at 11px; the window is those plus the overscan.
    expect(rows('expanded').length).toBeLessThanOrEqual(40 + 2 * PREVIEW_OVERSCAN);
    expect((byId('export-preview-scroller') as HTMLDivElement).scrollTop).toBeGreaterThan(0);
  });
});

describe('rows are one line tall whatever they hold', () => {
  it('gives every code row the measured line height, in both panels', () => {
    renderDialog(project(50, 2));
    click('export-preview-expand-btn');
    const heights = [...document.querySelectorAll<HTMLElement>('[data-collapsed-line], [data-preview-line]')].map(
      (el) => el.style.height
    );
    expect(heights.length).toBeGreaterThan(0);
    expect(new Set(heights).size).toBe(1);
    expect(heights[0]).toMatch(/px$/);
  });
});

describe('copying the preview', () => {
  const selectAll = (panelId: string) => {
    const panel = byId(panelId) as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(panel);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return panel;
  };
  // The event can be delivered anywhere in the document: the listener is on the document, and where
  // the browser puts the event is not something the preview controls.
  const copyFrom = (target: HTMLElement) => {
    const store: Record<string, string> = {};
    const event = new Event('copy', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    event.clipboardData = { setData: (type: string, value: string) => (store[type] = value) };
    act(() => {
      target.dispatchEvent(event);
    });
    return { store, prevented: event.defaultPrevented };
  };

  it('hands over the whole file when the whole panel is selected, not the rows in the window', () => {
    renderDialog(project(2000));
    const { store, prevented } = copyFrom(selectAll('export-preview-collapsed'));
    expect(prevented).toBe(true);
    const lines = store['text/plain'].split('\n');
    expect(lines.length).toBeGreaterThan(2000);
    expect(store['text/plain']).toContain('key_1999');
  });

  it('still replaces the copy when the event is delivered outside the panel', () => {
    renderDialog(project(2000));
    selectAll('export-preview-collapsed');
    const { store, prevented } = copyFrom(document.body);
    expect(prevented).toBe(true);
    expect(store['text/plain']).toContain('key_1999');
  });

  it('hands over the whole file on a file of very short lines', () => {
    renderDialog(tinyProject(1500));
    const { store, prevented } = copyFrom(selectAll('export-preview-collapsed'));
    expect(prevented).toBe(true);
    expect(store['text/plain'].split('\n').length).toBeGreaterThan(1500);
    expect(store['text/plain']).toContain('name="a1499"');
  });

  it('leaves a selection of most of the drawn rows to the browser', () => {
    renderDialog(project(2000));
    const panel = byId('export-preview-collapsed') as HTMLElement;
    const drawn = [...panel.querySelectorAll('[data-collapsed-line]')];
    const range = document.createRange();
    range.setStartBefore(drawn[0]);
    range.setEndAfter(drawn[Math.floor(drawn.length * 0.9)]);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    // Most of the rows, but not the last one: the reader gets what they selected.
    expect(copyFrom(panel).prevented).toBe(false);
  });

  it('leaves a partial selection to the browser', () => {
    renderDialog(project(2000));
    const panel = byId('export-preview-collapsed') as HTMLElement;
    const row = panel.querySelector('[data-collapsed-line]') as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(row);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    expect(copyFrom(panel).prevented).toBe(false);
  });
});

describe('an explanation that scrolls in above the viewport', () => {
  it('moves the scroll position by its height, so nothing under it slides', () => {
    noteHeight = 40;
    renderDialog(project(400, 100));
    const panel = byId('export-preview-collapsed') as HTMLDivElement;

    // Far below the line that carries the explanation: it is not in the document, so the table has
    // never seen its height.
    scrollPanelTo('collapsed', 2300);
    expect(document.querySelector('[data-collapsed-note]')).toBeNull();

    // Scrolling back up brings it in above the top edge. The spacer above it shrinks by a bare line
    // while the row adds the line and its 40px explanation, so the panel is carried by those 40px.
    noteTop = -60;
    scrollPanelTo('collapsed', 1900);
    expect(document.querySelector('[data-collapsed-note]')).not.toBeNull();
    expect(panel.scrollTop).toBe(1940);
  });

  it('leaves the scroll position alone for an explanation that comes in below the top edge', () => {
    noteHeight = 40;
    noteTop = 1000;
    renderDialog(project(400, 100));
    const panel = byId('export-preview-collapsed') as HTMLDivElement;
    scrollPanelTo('collapsed', 2300);
    scrollPanelTo('collapsed', 1900);
    expect(document.querySelector('[data-collapsed-note]')).not.toBeNull();
    expect(panel.scrollTop).toBe(1900);
  });
});

// A search jump must never draw the window it is about to leave. The window is cut at the first hit
// in the same render that draws its marks, so the panel lands in one render instead of drawing the
// rows from the top of the file and then jumping away from them: on his 1,166-line file that was a
// whole extra render of 87 rows, and about 15% of what the run cost at 6x and 8x CPU.
describe('a search run lands on its first hit in one render', () => {
  it('draws the hit window in the first render after the run', () => {
    const data = project(2000);
    const commits: { lines: number[]; marks: number }[] = [];
    const snapshot = () => {
      commits.push({
        lines: [...document.querySelectorAll('[data-preview-line]')].map((el) => Number(el.getAttribute('data-preview-line'))),
        marks: document.querySelectorAll('[data-search-hit]').length,
      });
    };
    act(() => {
      root.render(
        <Profiler id="export" onRender={snapshot}>
          <ExportModal isOpen onClose={() => {}} project={data} />
        </Profiler>
      );
    });
    flushFrames();
    click('export-preview-expand-btn');
    click('export-preview-search-btn-expanded');

    const input = byId('export-preview-search-input') as HTMLInputElement;
    input.value = 'key_1500';
    commits.length = 0;
    click('export-preview-search-run');

    const hit = document.querySelector('[data-search-hit]');
    expect(hit).not.toBeNull();
    const hitLine = Number(hit?.closest<HTMLElement>('[data-preview-line]')?.dataset.previewLine);
    expect(hitLine).toBeGreaterThan(1000);

    // The first render after the run already draws the hit's window: the panel never commits a
    // window it is about to leave. Before, the first commit drew the rows from the top of the file
    // with no hit in them, and only the second one jumped.
    expect(commits.length).toBeGreaterThan(0);
    const first = commits[0];
    expect(Math.min(...first.lines)).toBeLessThanOrEqual(hitLine);
    expect(Math.max(...first.lines)).toBeGreaterThanOrEqual(hitLine);
  });
});
