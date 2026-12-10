// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PREFETCH_DEFAULT,
  PREFETCH_MAX,
  PREFETCH_MIN,
  clampPrefetchCount,
  getPrefetchCount,
  getPrefetchEnabled,
  setPrefetchCount,
  setPrefetchEnabled,
} from './prefetchSettings';
import { prefetchUpcoming, resetSuggestPrefetch, upcomingUntranslatedSources } from './suggestPrefetch';
import {
  addCustomProvider,
  getCustomProviders,
  removeCustomProvider,
  setActiveProviderId,
  setActiveSourceLang,
} from './translator';
import { cacheKeyFor, cachedSegmentLookup } from './translatorCache';
import type { ResourceItem } from '../../types';

const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `Word${String.fromCharCode(97 + ((from + i) % 26))}${from + i}`);
let calls: string[][];

function stubGemini(opts: { fail?: boolean } = {}) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      // The batch prompt lists the strings as a JSON array of {id, text}; read that array.
      const promptText: string = body.contents[0].parts[0].text;
      const list: Array<{ id: number; text: string }> = JSON.parse(/\[\s*\{\s*"id"[\s\S]*\}\s*\]/.exec(promptText)![0]);
      const ids = list.map((x) => [x.id, x.text] as const);
      calls.push(ids.map((m) => m[1]));
      if (opts.fail) return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
      const out = ids.map((m) => ({ id: m[0], text: `ar-${m[1]}` }));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }), { status: 200 });
    })
  );
}

beforeEach(() => {
  localStorage.clear();
  setActiveSourceLang('en');
  for (const p of getCustomProviders()) removeCustomProvider(p.id);
  resetSuggestPrefetch();
  setPrefetchEnabled(true); // off by default: the batch tests turn it on
  addCustomProvider({ name: 'Gemini', type: 'gemini', apiKey: 'k-test' });
});
afterEach(() => vi.unstubAllGlobals());

describe('prefetch settings', () => {
  it('defaults to off, 10 strings', () => {
    localStorage.clear();
    expect(getPrefetchEnabled()).toBe(false);
    expect(getPrefetchCount()).toBe(PREFETCH_DEFAULT);
    expect(PREFETCH_DEFAULT).toBe(10);
  });
  it('clamps the count to 5..25 and ignores junk', () => {
    expect(clampPrefetchCount(1)).toBe(PREFETCH_MIN);
    expect(clampPrefetchCount(99)).toBe(PREFETCH_MAX);
    expect(clampPrefetchCount(12.7)).toBe(13);
    expect(clampPrefetchCount(NaN)).toBe(PREFETCH_DEFAULT);
    localStorage.setItem('app_prefetch_count_v1', 'abc');
    expect(getPrefetchCount()).toBe(PREFETCH_DEFAULT);
  });
  it('keeps an explicit choice', () => {
    setPrefetchEnabled(true);
    expect(getPrefetchEnabled()).toBe(true);
    setPrefetchEnabled(false);
    expect(getPrefetchEnabled()).toBe(false);
  });
  it('persists', () => {
    setPrefetchEnabled(false);
    setPrefetchCount(7);
    expect(getPrefetchEnabled()).toBe(false);
    expect(getPrefetchCount()).toBe(7);
    setPrefetchCount(100);
    expect(getPrefetchCount()).toBe(25);
  });
});

describe('prefetchUpcoming', () => {
  it('sends one batch of N and fills the cache', async () => {
    stubGemini();
    const up = words(30);
    await prefetchUpcoming(up, 'ar', 'Arabic');
    expect(calls.length).toBe(1);
    expect(calls[0]).toEqual(up.slice(0, 10));
    expect(cachedSegmentLookup(cacheKeyFor(up[0], 'ar', undefined))?.text).toBe(`ar-${up[0]}`);
  });
  it('uses the chosen count', async () => {
    stubGemini();
    setPrefetchCount(5);
    await prefetchUpcoming(words(30), 'ar', 'Arabic');
    expect(calls[0].length).toBe(5);
  });
  it('sends nothing while the first upcoming string is already covered', async () => {
    stubGemini();
    const up = words(30);
    await prefetchUpcoming(up, 'ar', 'Arabic');
    await prefetchUpcoming(up.slice(1), 'ar', 'Arabic');
    await prefetchUpcoming(up.slice(9), 'ar', 'Arabic');
    expect(calls.length).toBe(1);
    await prefetchUpcoming(up.slice(10), 'ar', 'Arabic');
    expect(calls.length).toBe(2);
    expect(calls[1]).toEqual(up.slice(10, 20));
  });
  it('does not pay again for a batch that failed', async () => {
    stubGemini({ fail: true });
    const up = words(12);
    await prefetchUpcoming(up, 'ar', 'Arabic');
    const n = calls.length;
    await prefetchUpcoming(up, 'ar', 'Arabic');
    expect(calls.length).toBe(n);
  });
  it('needs at least 2 strings', async () => {
    stubGemini();
    await prefetchUpcoming(words(1), 'ar', 'Arabic');
    await prefetchUpcoming([], 'ar', 'Arabic');
    expect(calls.length).toBe(0);
  });
  it('does nothing when switched off', async () => {
    stubGemini();
    setPrefetchEnabled(false);
    await prefetchUpcoming(words(12), 'ar', 'Arabic');
    expect(calls.length).toBe(0);
  });
  it('does nothing for a free engine', async () => {
    stubGemini();
    setActiveProviderId('google');
    await prefetchUpcoming(words(12), 'ar', 'Arabic');
    expect(calls.length).toBe(0);
  });
  it('leaves out strings with syntax the batch cannot protect', async () => {
    stubGemini();
    await prefetchUpcoming(['Hello %s', 'Plain one', '{count, plural, one {a} other {b}}', 'Plain two', 'say "x"'], 'ar', 'Arabic');
    expect(calls[0]).toEqual(['Plain one', 'Plain two']);
  });
  it('skips a second call while one is in flight', async () => {
    stubGemini();
    const up = words(12);
    await Promise.all([prefetchUpcoming(up, 'ar', 'Arabic'), prefetchUpcoming(words(12, 100), 'ar', 'Arabic')]);
    expect(calls.length).toBe(1);
  });
  it('a new target language is a fresh start', async () => {
    stubGemini();
    const up = words(12);
    await prefetchUpcoming(up, 'ar', 'Arabic');
    await prefetchUpcoming(up, 'fr', 'French');
    expect(calls.length).toBe(2);
  });
  it('a new provider key is a fresh start', async () => {
    stubGemini();
    const up = words(12);
    await prefetchUpcoming(up, 'ar', 'Arabic');
    addCustomProvider({ name: 'Gemini 2', type: 'gemini', apiKey: 'k-other' });
    await prefetchUpcoming(up, 'ar', 'Arabic');
    expect(calls.length).toBe(2);
  });
});

describe('upcomingUntranslatedSources', () => {
  const s = (source: string, o: Partial<ResourceItem> = {}) =>
    ({ id: source, name: source, type: 'string', source, target: '', status: 'untranslated', ...o }) as unknown as ResourceItem;
  it('keeps only plain untranslated, translatable, empty strings after the current one', () => {
    const items = [
      s('Current'),
      s('Next'),
      s('Done', { status: 'translated', target: 'x' } as never),
      s('Typed', { target: 'مكتوب' } as never),
      s('Locked', { translatable: false } as never),
      { ...s('Plural'), type: 'plural' } as unknown as ResourceItem,
      { ...s('Arr'), type: 'array' } as unknown as ResourceItem,
      s('Last'),
    ];
    expect(upcomingUntranslatedSources(items, 0)).toEqual(['Next', 'Last']);
    expect(upcomingUntranslatedSources(items, 7)).toEqual([]);
  });
  it('looks only a window ahead', () => {
    const items = Array.from({ length: 50 }, (_, i) => s(`Item${i}`));
    expect(upcomingUntranslatedSources(items, 0, 5).length).toBe(5);
  });
});
