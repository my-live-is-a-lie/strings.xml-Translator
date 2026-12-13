// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArrayStringItem, PluralStringItem, ResourceItem, SingleStringItem } from '../types';
import { suggestTranslation } from '../utils/translation/translator';
import { prefetchUpcoming } from '../utils/translation/suggestPrefetch';
import { useSuggest } from './useSuggest';

vi.mock('../utils/translation/suggestPrefetch', () => ({ prefetchUpcoming: vi.fn(async () => {}) }));
const mockPrefetch = vi.mocked(prefetchUpcoming);
let upcoming: (() => string[]) | undefined;
const asUpcoming = (f: (() => string[]) | undefined) => (f ? () => ({ sources: f(), names: f().map((_, i) => `k${i}`) }) : undefined);

vi.mock('../utils/translation/translator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/translation/translator')>();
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
  /** The editor's draft copy of the string; defaults to `item` (they differ once the user types). */
  draft?: ResourceItem;
  autoTranslate?: boolean;
  plurals?: PluralStringItem['items'];
};
type Api = ReturnType<typeof useSuggest>;

let container: HTMLDivElement;
let root: Root;
let api: Api;
let writes: Array<[ResourceItem, { undoDeletesText?: boolean } | undefined]>;
let updateDraftItem: (i: ResourceItem, o?: { undoDeletesText?: boolean }) => void;

function Harness({ item, draft, autoTranslate = false, plurals = [] }: Props) {
  const result = useSuggest({
    item,
    draftItem: draft ?? item,
    targetLang: 'ar',
    targetLocaleName: 'Arabic',
    normalizedPluralItems: plurals,
    autoTranslate,
    updateDraftItem,
    getUpcoming: asUpcoming(upcoming),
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
  mockPrefetch.mockClear();
  upcoming = undefined;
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
    // A new object for the same string re-runs the effect; only the once-per-string guard stops a second request.
    await render({ item: { ...item }, autoTranslate: true });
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

// A plural block whose Arabic target needs the categories the source lacks (zero, two, few, many).
// The body is unusual on purpose, so the built-in Arabic glossary cannot answer for it.
const ICU_SOURCE = '{count, plural, one {# widget} other {# widgets}}';
const ICU_MAIN_REPLY = '{count, plural, one {# ودجت} other {# ودجتات}}';
const isCombinedMessage = (text: string) => text.startsWith('{n, plural');

describe('useSuggest: ICU plural categories', () => {
  it('asks once for the added categories: the prefetch and the fill share the reply', async () => {
    let releaseMain!: (v: ReturnType<typeof ok>) => void;
    mockSuggest.mockImplementation(async (text: string) => {
      if (isCombinedMessage(text)) return ok(text.replace(/# widgets/g, '# ودجتات'));
      return new Promise((r) => (releaseMain = r));
    });
    await render({ item: str('s1', ICU_SOURCE) });
    let run!: Promise<void>;
    act(() => {
      run = api.handleSuggest();
    });
    await flush(); // the prefetch has asked for the added categories while the main request is open
    await act(async () => {
      releaseMain(ok(ICU_MAIN_REPLY));
      await run;
    });
    const combined = mockSuggest.mock.calls.filter(([text]) => isCombinedMessage(text as string));
    expect(combined).toHaveLength(1);
    const written = writes[0][0] as SingleStringItem;
    expect(written.target).toContain('zero {# ودجتات}');
    expect(written.target).toContain('many {# ودجتات}');
    expect(written.status).toBe('translated');
    expect(api.icuUnfilled).toEqual([]);
  });

  it('lists the categories no engine answered for, and still fills the main text', async () => {
    mockSuggest.mockImplementation(async (text: string) =>
      isCombinedMessage(text) || text === '# widgets' ? heuristic(text) : ok(ICU_MAIN_REPLY)
    );
    await render({ item: str('s1', ICU_SOURCE) });
    await act(async () => api.handleSuggest());
    expect(writes).toHaveLength(1);
    expect((writes[0][0] as SingleStringItem).target).toContain('one {# ودجت}');
    expect([...api.icuUnfilled].sort()).toEqual(['few', 'many', 'two', 'zero']);
    expect(api.noSuggestion).toBe(false);
  });
});

describe('useSuggest: which copy of the string each path reads', () => {
  const stored = { ...str('s1', 'Stored source'), target: '' };
  const edited = { ...str('s1', 'Edited source'), target: 'typed by hand' };

  it('manual Suggest reads the draft copy and writes onto it', async () => {
    mockSuggest.mockResolvedValue(ok('نتيجة'));
    await render({ item: stored, draft: edited });
    await act(async () => api.handleSuggest());
    expect(mockSuggest.mock.calls[0][0]).toBe('Edited source');
    expect(writes[0][0]).toMatchObject({ source: 'Edited source', target: 'نتيجة' });
  });

  it('Auto Translate reads the stored item, not the draft', async () => {
    mockSuggest.mockResolvedValue(ok('نتيجة'));
    await render({ item: stored, draft: edited, autoTranslate: true });
    await flush();
    expect(mockSuggest.mock.calls[0][0]).toBe('Stored source');
    expect(writes[0][0]).toMatchObject({ source: 'Stored source', target: 'نتيجة' });
  });
});

describe('useSuggest: partial results and failures', () => {
  it('plural: a rejected quantity is reported while the others still fill', async () => {
    mockSuggest.mockImplementation(async (text: string) => (text === 'one item' ? rejected(text) : ok(`AR:${text}`)));
    await render({ item: plural, plurals: plural.items });
    await act(async () => api.handleSuggest());
    const written = writes[0][0] as PluralStringItem;
    expect(written.items.map((i) => i.target)).toEqual(['', 'AR:many items']);
    expect(written.status).toBe('translated');
    expect(api.icuRejected).toBe(true);
    expect(api.noSuggestion).toBe(false);
  });

  it('array: a rejected element is reported while the others still fill', async () => {
    mockSuggest.mockImplementation(async (text: string) => (text === 'Red' ? rejected(text) : ok(`AR:${text}`)));
    await render({ item: arr });
    await act(async () => api.handleSuggest());
    const written = writes[0][0] as ArrayStringItem;
    expect(written.items.map((i) => i.target)).toEqual(['', 'AR:Blue']);
    expect(api.icuRejected).toBe(true);
    expect(api.noSuggestion).toBe(false);
  });

  it('plural with nothing fillable keeps the status and says so', async () => {
    mockSuggest.mockResolvedValue(heuristic('x'));
    await render({ item: plural, plurals: plural.items });
    await act(async () => api.handleSuggest());
    expect((writes[0][0] as PluralStringItem).status).toBe('untranslated');
    expect(api.noSuggestion).toBe(true);
  });

  it('a request that throws is logged, writes nothing and stops the spinner', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockSuggest.mockRejectedValue(new Error('network down'));
    await render({ item: str('s1') });
    await act(async () => api.handleSuggest());
    expect(writes).toHaveLength(0);
    expect(api.isSuggesting).toBe(false);
    expect(log).toHaveBeenCalledWith('Translation error:', expect.any(Error));
    log.mockRestore();
  });
});

describe('useSuggest: auto translate, other shapes', () => {
  it('does not run for a string marked not translatable', async () => {
    await render({ item: { ...str('s1'), translatable: false }, autoTranslate: true });
    await flush();
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it('fills a plural, every quantity the target language uses', async () => {
    mockSuggest.mockImplementation(async (text: string) => ok(`AR:${text}`));
    await render({ item: plural, autoTranslate: true });
    await flush();
    const written = writes[0][0] as PluralStringItem;
    expect(written.items.length).toBeGreaterThan(0);
    expect(written.items.every((i) => i.target.startsWith('AR:'))).toBe(true);
    expect(written.status).toBe('translated');
    expect(writes[0][1]).toEqual({ undoDeletesText: true });
  });

  it('fills an array', async () => {
    mockSuggest.mockImplementation(async (text: string) => ok(`AR:${text}`));
    await render({ item: arr, autoTranslate: true });
    await flush();
    expect((writes[0][0] as ArrayStringItem).items.map((i) => i.target)).toEqual(['AR:Red', 'AR:Blue']);
  });

  it('writes nothing for a reply that is only whitespace', async () => {
    mockSuggest.mockResolvedValue(ok('   '));
    await render({ item: str('s1'), autoTranslate: true });
    await flush();
    expect(writes).toHaveLength(0);
  });
});

describe('useSuggest: the spinner follows the run that owns it', () => {
  const pending = () => {
    let release!: (v: ReturnType<typeof ok>) => void;
    const p = new Promise<ReturnType<typeof ok>>((r) => (release = r));
    return { p, release: (v: ReturnType<typeof ok>) => release(v) };
  };

  it('moving from an in-flight auto run to a translated string stops the spinner', async () => {
    const first = pending();
    mockSuggest.mockImplementationOnce(() => first.p);
    await render({ item: str('s1'), autoTranslate: true });
    expect(api.isSuggesting).toBe(true);
    await render({ item: { ...str('s2'), status: 'translated' }, autoTranslate: true });
    expect(api.isSuggesting).toBe(false);
    await act(async () => first.release(ok('late')));
    expect(writes).toHaveLength(0);
    expect(api.isSuggesting).toBe(false);
  });

  it('turning Auto Translate off while a run is in flight stops the spinner', async () => {
    const first = pending();
    mockSuggest.mockImplementationOnce(() => first.p);
    const item = str('s1');
    await render({ item, autoTranslate: true });
    expect(api.isSuggesting).toBe(true);
    await render({ item, autoTranslate: false });
    expect(api.isSuggesting).toBe(false);
    await act(async () => first.release(ok('late')));
    expect(writes).toHaveLength(0);
  });

  it('cancelling the auto run does not hide a manual Suggest that is still running', async () => {
    const auto = pending();
    const manual = pending();
    mockSuggest.mockImplementationOnce(() => auto.p).mockImplementationOnce(() => manual.p);
    const item = str('s1');
    await render({ item, autoTranslate: true });
    let run!: Promise<void>;
    act(() => {
      run = api.handleSuggest();
    });
    await render({ item, autoTranslate: false }); // cancels the auto run only
    expect(api.isSuggesting).toBe(true);
    await act(async () => {
      manual.release(ok('manual'));
      await run;
    });
    expect(writes.map((w) => (w[0] as SingleStringItem).target)).toEqual(['manual']);
    expect(api.isSuggesting).toBe(false);
  });

  it('a finished auto run leaves the spinner off when the string later changes', async () => {
    mockSuggest.mockResolvedValue(ok('x'));
    await render({ item: str('s1'), autoTranslate: true });
    await flush();
    expect(api.isSuggesting).toBe(false);
    await render({ item: { ...str('s2'), status: 'translated' }, autoTranslate: true });
    expect(api.isSuggesting).toBe(false);
  });
});

describe('useSuggest: prefetch of the next strings', () => {
  it('a good press on a plain string prefetches the upcoming sources', async () => {
    mockSuggest.mockResolvedValue(ok('مرحبا'));
    upcoming = () => ['Next one', 'Next two'];
    await render({ item: str('s1') });
    await act(async () => api.handleSuggest());
    expect(mockPrefetch).toHaveBeenCalledTimes(1);
    expect(mockPrefetch).toHaveBeenCalledWith(['Next one', 'Next two'], 'ar', 'Arabic', ['k0', 'k1']);
  });
  it('no prefetch after a failed or rejected press', async () => {
    upcoming = () => ['Next one', 'Next two'];
    mockSuggest.mockResolvedValue(heuristic('Hello'));
    await render({ item: str('s1') });
    await act(async () => api.handleSuggest());
    mockSuggest.mockResolvedValue(rejected('Hello'));
    await act(async () => api.handleSuggest());
    expect(mockPrefetch).not.toHaveBeenCalled();
  });
  it('no prefetch after an aborted press', async () => {
    upcoming = () => ['Next one', 'Next two'];
    let release!: (v: ReturnType<typeof ok>) => void;
    mockSuggest.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await render({ item: str('s1') });
    let first!: Promise<void>;
    act(() => { first = Promise.resolve(api.handleSuggest()); });
    mockSuggest.mockResolvedValueOnce(heuristic('Hello'));
    await act(async () => api.handleSuggest());
    await act(async () => { release(ok('late')); await first; });
    expect(mockPrefetch).not.toHaveBeenCalled();
  });
  it('plural and array presses do not prefetch', async () => {
    upcoming = () => ['Next one', 'Next two'];
    mockSuggest.mockImplementation(async (t: string) => ok(`AR:${t}`));
    await render({ item: plural, plurals: plural.items });
    await act(async () => api.handleSuggest());
    await render({ item: arr });
    await act(async () => api.handleSuggest());
    expect(mockPrefetch).not.toHaveBeenCalled();
  });
});
