// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArrayStringItem, PluralStringItem, ResourceItem, SingleStringItem } from '../types';
import { suggestTranslation } from '../utils/translator';
import { useSuggest } from './useSuggest';

vi.mock('../utils/translator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/translator')>();
  return { ...actual, suggestTranslation: vi.fn() };
});

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const mockSuggest = vi.mocked(suggestTranslation);
const ok = (text: string) => ({ text, source: 'google' as const });
const heuristic = (text: string) => ({ text, source: 'heuristic' as const });
const rejected = (text: string) => ({ text, source: 'heuristic' as const, icuRejected: true });

const base = { id: 'a', name: 'a', order: 0 } as const;
const str = (id: string, source = 'Hello'): SingleStringItem => ({
  ...base,
  id,
  name: id,
  type: 'string',
  source,
  target: '',
  status: 'untranslated',
});
const plural: PluralStringItem = {
  ...base,
  id: 'p',
  name: 'p',
  type: 'plural',
  status: 'untranslated',
  items: [
    { quantity: 'one', source: 'one item', target: '' },
    { quantity: 'other', source: 'many items', target: '' },
  ],
};
const arr: ArrayStringItem = {
  ...base,
  id: 'r',
  name: 'r',
  type: 'array',
  status: 'untranslated',
  items: [
    { index: 0, source: 'Red', target: '' },
    { index: 1, source: 'Blue', target: '' },
  ],
};

type Props = {
  item: ResourceItem;
  autoTranslate?: boolean;
  plurals?: PluralStringItem['items'];
};
type Api = ReturnType<typeof useSuggest>;

let container: HTMLDivElement;
let root: Root;
let api: Api;
let writes: Array<[ResourceItem, { undoDeletesText?: boolean } | undefined]>;
let updateDraftItem: (i: ResourceItem, o?: { undoDeletesText?: boolean }) => void;

function Harness({ item, autoTranslate = false, plurals = [] }: Props) {
  const result = useSuggest({
    item,
    draftItem: item,
    targetLang: 'ar',
    targetLocaleName: 'Arabic',
    normalizedPluralItems: plurals,
    autoTranslate,
    updateDraftItem,
  });
  useEffect(() => {
    api = result;
  });
  return null;
}
const render = (props: Props) => act(async () => root.render(createElement(Harness, props)));
const flush = () => act(async () => {});

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  writes = [];
  updateDraftItem = (i, o) => void writes.push([i, o]);
  mockSuggest.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('useSuggest: manual suggest', () => {
  it('fills a plain string and marks it translated by the engine', async () => {
    mockSuggest.mockResolvedValue(ok('مرحبا'));
    const item = str('s1');
    await render({ item });
    await act(async () => api.handleSuggest());
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toMatchObject({ target: 'مرحبا', status: 'translated', translationSource: 'ai', translationEngine: 'google' });
    expect(writes[0][1]).toEqual({ undoDeletesText: true });
    expect(api.noSuggestion).toBe(false);
    expect(api.isSuggesting).toBe(false);
  });

  it('fills each plural quantity with its own reply', async () => {
    mockSuggest.mockImplementation(async (text: string) => ok(`AR:${text}`));
    await render({ item: plural, plurals: plural.items });
    await act(async () => api.handleSuggest());
    const written = writes[0][0] as PluralStringItem;
    expect(written.items.map((i) => i.target)).toEqual(['AR:one item', 'AR:many items']);
    expect(written.status).toBe('translated');
    expect(written.translationSource).toBe('ai');
  });

  it('fills every array element', async () => {
    mockSuggest.mockImplementation(async (text: string) => ok(`AR:${text}`));
    await render({ item: arr });
    await act(async () => api.handleSuggest());
    const written = writes[0][0] as ArrayStringItem;
    expect(written.items.map((i) => i.target)).toEqual(['AR:Red', 'AR:Blue']);
    expect(written.status).toBe('translated');
  });

  it('an ICU rejection sets the notice and leaves the draft alone', async () => {
    mockSuggest.mockResolvedValue(rejected('Hello'));
    await render({ item: str('s1') });
    await act(async () => api.handleSuggest());
    expect(writes).toHaveLength(0);
    expect(api.icuRejected).toBe(true);
    expect(api.noSuggestion).toBe(false);
  });

  it('an unfillable result (engine echoed the source) sets noSuggestion and writes nothing', async () => {
    mockSuggest.mockResolvedValue(heuristic('Hello'));
    await render({ item: str('s1') });
    await act(async () => api.handleSuggest());
    expect(writes).toHaveLength(0);
    expect(api.noSuggestion).toBe(true);
    expect(api.icuRejected).toBe(false);
  });

  it('a second call aborts the first: the first reply is never written', async () => {
    let resolveFirst!: (v: ReturnType<typeof ok>) => void;
    mockSuggest.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
    mockSuggest.mockResolvedValueOnce(ok('second'));
    await render({ item: str('s1') });
    let first!: Promise<void>;
    act(() => {
      first = api.handleSuggest();
    });
    await act(async () => api.handleSuggest());
    expect(writes.map((w) => (w[0] as SingleStringItem).target)).toEqual(['second']);
    await act(async () => {
      resolveFirst(ok('first'));
      await first;
    });
    expect(writes.map((w) => (w[0] as SingleStringItem).target)).toEqual(['second']);
    expect(api.isSuggesting).toBe(false);
  });

  it('moving to another string aborts the run: a late reply writes nothing', async () => {
    let resolveLate!: (v: ReturnType<typeof ok>) => void;
    mockSuggest.mockImplementation(() => new Promise((r) => (resolveLate = r)));
    await render({ item: str('s1') });
    let run!: Promise<void>;
    act(() => {
      run = api.handleSuggest();
    });
    expect(api.isSuggesting).toBe(true);
    await render({ item: str('s2') });
    await act(async () => {
      resolveLate(ok('late'));
      await run;
    });
    expect(writes).toHaveLength(0);
  });

  it('unmounting aborts the run: a late reply writes nothing', async () => {
    let resolveLate!: (v: ReturnType<typeof ok>) => void;
    mockSuggest.mockImplementation(() => new Promise((r) => (resolveLate = r)));
    await render({ item: str('s1') });
    let run!: Promise<void>;
    act(() => {
      run = api.handleSuggest();
    });
    act(() => root.render(null));
    await act(async () => {
      resolveLate(ok('late'));
      await run;
    });
    expect(writes).toHaveLength(0);
  });

  it('notices of one string are cleared when another string opens', async () => {
    mockSuggest.mockResolvedValue(heuristic('Hello'));
    await render({ item: str('s1') });
    await act(async () => api.handleSuggest());
    expect(api.noSuggestion).toBe(true);
    await render({ item: str('s2') });
    expect(api.noSuggestion).toBe(false);
    expect(api.icuRejected).toBe(false);
    expect(api.icuUnfilled).toEqual([]);
  });
});

describe('useSuggest: auto translate', () => {
  it('translates an untranslated string once per string and language', async () => {
    mockSuggest.mockResolvedValue(ok('مرحبا'));
    const item = str('s1');
    await render({ item, autoTranslate: true });
    await flush();
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toMatchObject({ target: 'مرحبا', status: 'translated' });
    expect(writes[0][1]).toEqual({ undoDeletesText: true });
    const calls = mockSuggest.mock.calls.length;
    await render({ item, autoTranslate: true });
    await flush();
    expect(mockSuggest.mock.calls.length).toBe(calls);
  });

  it('does nothing when Auto Translate is off, or the string is already translated', async () => {
    mockSuggest.mockResolvedValue(ok('x'));
    await render({ item: str('s1'), autoTranslate: false });
    await flush();
    await render({ item: { ...str('s2'), status: 'translated' }, autoTranslate: true });
    await flush();
    expect(mockSuggest).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('a cancelled run (string changed) can run again when the string comes back', async () => {
    let resolveFirst!: (v: ReturnType<typeof ok>) => void;
    mockSuggest.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
    mockSuggest.mockResolvedValue(ok('again'));
    const s1 = str('s1');
    await render({ item: s1, autoTranslate: true });
    await render({ item: str('s2'), autoTranslate: true });
    await act(async () => resolveFirst(ok('stale')));
    await flush();
    expect(writes.map((w) => (w[0] as SingleStringItem).id)).toEqual(['s2']);
    writes = [];
    await render({ item: s1, autoTranslate: true });
    await flush();
    expect(writes.map((w) => (w[0] as SingleStringItem).target)).toEqual(['again']);
  });

  it('writes nothing when the engine only echoed the source (heuristic)', async () => {
    mockSuggest.mockResolvedValue(heuristic('Hello'));
    await render({ item: str('s1'), autoTranslate: true });
    await flush();
    expect(writes).toHaveLength(0);
  });
});
