// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearTranslationCache,
  prewarmProviderBatch,
  saveCustomProviders,
  setActiveProviderId,
  setActiveSourceLang,
  suggestTranslation,
} from '../src/utils/translator';
import { getProviderRuntimeErrorsSnapshot, clearProviderRuntimeError } from '../src/utils/providerModels';
import { dailyUsageSink } from '../src/utils/usageMeter';

const geminiReply = (items: Array<{ id: number; text: string }>, usage = true) =>
  new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(items) }] } }],
      ...(usage ? { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 } } : {}),
    }),
    { status: 200 }
  );

/** The texts a batch request carries, read back from its prompt (the list after "Input:"). */
const sentTexts = (init: unknown): string[] => {
  const prompt = JSON.parse(String((init as RequestInit).body)).contents[0].parts[0].text as string;
  return (JSON.parse(prompt.slice(prompt.indexOf('Input:') + 6)) as Array<{ id: number; text: string }>).map((x) => x.text);
};

/** Answers every batch request with "ترجمة <text>" for each string in it. */
const answerAll = (calls: string[][] = []) =>
  vi.fn(async (_url: string, init?: RequestInit) => {
    const texts = sentTexts(init);
    calls.push(texts);
    return geminiReply(texts.map((t, id) => ({ id, text: `ترجمة ${t}` })));
  });

const words = (n: number, prefix = 'Sentence') => Array.from({ length: n }, (_, i) => `${prefix} number ${i} here`);

describe('prewarmProviderBatch with a Gemini provider', () => {
  beforeEach(() => {
    clearTranslationCache();
    dailyUsageSink.reset();
    setActiveSourceLang('en');
    saveCustomProviders([{ id: 'gem-1', name: 'Gemini', type: 'gemini', apiKey: 'AIza-test-key' }]);
    setActiveProviderId('gem-1');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    clearProviderRuntimeError('gem-1');
    setActiveSourceLang('en');
    setActiveProviderId('google');
  });

  it('sends 60 plain strings as 3 requests (25, 25, 10) and fills the cache, so the per-string path makes none', async () => {
    const calls: string[][] = [];
    const fetchMock = answerAll(calls);
    vi.stubGlobal('fetch', fetchMock);
    const texts = words(60);
    await prewarmProviderBatch(texts, 'ar');
    expect(calls.map((c) => c.length)).toEqual([25, 25, 10]);
    expect(calls.flat()).toEqual(texts);
    for (const call of fetchMock.mock.calls) expect(String(call[0])).toContain('generativelanguage.googleapis.com');

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const hit = await suggestTranslation(texts[41], 'ar');
    expect(hit).toEqual({ text: `ترجمة ${texts[41]}`, source: 'gemini' });
  });

  it('sends only plain, new strings: not placeholders, markup, quotes, glossary terms, numbers, duplicates or cached ones', async () => {
    const calls: string[][] = [];
    vi.stubGlobal('fetch', answerAll(calls));
    await prewarmProviderBatch(['Cached already here'], 'ar'); // one string: below the batch minimum
    expect(calls).toEqual([]);
    // fill the cache for one string through a real batch first
    await prewarmProviderBatch(['Cached already here', 'Another plain one'], 'ar');
    calls.length = 0;
    await prewarmProviderBatch(
      [
        'Cached already here',
        'Hello %s there',
        'Hello <b>there</b>',
        'Say "hi" now',
        'Two\nlines',
        'Save', // glossary term
        '12:30',
        'Plain text one',
        'Plain text one',
        'Plain text two',
        ' padded ',
        'Cost is {price} now',
      ],
      'ar'
    );
    expect(calls).toEqual([['Plain text one', 'Plain text two']]);
  });

  it('never lets a batch reply replace a glossary term', async () => {
    vi.stubGlobal('fetch', answerAll());
    await prewarmProviderBatch(['Save', 'Plain text one', 'Plain text two'], 'ar');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await suggestTranslation('Save', 'ar')).toEqual({ text: 'حفظ', source: 'glossary' });
  });

  it('makes no request for fewer than two new strings, or without a key', async () => {
    const fetchMock = answerAll();
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(['Only one plain string'], 'ar');
    await prewarmProviderBatch(['12', 'Save', 'Hello %s there', 'Only one plain string'], 'ar');
    saveCustomProviders([{ id: 'gem-1', name: 'Gemini', type: 'gemini' }]);
    await prewarmProviderBatch(words(5), 'ar');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('leaves a string the batch did not translate cleanly to the per-string path, and keeps the good ones', async () => {
    const texts = ['Open the door', 'Close the door', 'Lock the door', 'Unlock the door', 'Knock on the door'];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        geminiReply([
          { id: 0, text: 'افتح الباب' },
          { id: 1, text: 'Close the door' }, // echo: not translated
          { id: 2, text: 'اقفل الباب %s' }, // added placeholder
          // id 3 missing
          { id: 4, text: 'اطرق الباب\nمرتين' }, // added line break
        ])
      )
    );
    await prewarmProviderBatch(texts, 'ar');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); })); // per-string path can only fail now
    expect((await suggestTranslation(texts[0], 'ar')).source).toBe('gemini');
    for (const t of texts.slice(1)) expect((await suggestTranslation(t, 'ar')).source).not.toBe('gemini');
  });

  it('applies the same clean-up to a batch reply as the per-string path (outer spaces, stray breaks)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiReply([{ id: 0, text: '  افتح الباب  ' }, { id: 1, text: 'اغلق الباب' }])));
    await prewarmProviderBatch(['Open the door', 'Close the door'], 'ar');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await suggestTranslation('Open the door', 'ar')).text).toBe('افتح الباب');
  });

  it('cleans a stray byte-order mark out of a batch reply, as the per-string path does', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiReply([{ id: 0, text: 'افتح\uFEFFالباب' }, { id: 1, text: 'اغلق الباب' }])));
    await prewarmProviderBatch(['Open the door', 'Close the door'], 'ar');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await suggestTranslation('Open the door', 'ar')).text).toBe('افتحالباب');
  });

  it('asks for the project source language and caches under it', async () => {
    setActiveSourceLang('fr');
    let prompt = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        prompt = JSON.parse(String(init?.body)).contents[0].parts[0].text;
        return geminiReply(sentTexts(init).map((t, id) => ({ id, text: `ترجمة ${t}` })));
      })
    );
    await prewarmProviderBatch(['Bonjour mon ami', 'Bonne nuit mon ami'], 'ar');
    expect(prompt).toContain('from French');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await suggestTranslation('Bonjour mon ami', 'ar')).source).toBe('gemini');
    setActiveSourceLang('en');
    expect((await suggestTranslation('Bonjour mon ami', 'ar')).source).not.toBe('gemini');
  });

  it('clears an earlier key problem once a batch succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 })));
    await prewarmProviderBatch(words(3), 'ar');
    expect(getProviderRuntimeErrorsSnapshot().has('gem-1')).toBe(true);
    vi.stubGlobal('fetch', answerAll());
    await prewarmProviderBatch(words(3, 'Other'), 'ar');
    expect(getProviderRuntimeErrorsSnapshot().has('gem-1')).toBe(false);
  });

  it('stops after a failed batch: the remaining strings are left to the per-string path', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(words(60), 'ar');
    // Only the first batch was tried, on the default model list (4 models), not 3 batches x models.
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('shows a key problem on the provider card and stops at once', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(words(60), 'ar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getProviderRuntimeErrorsSnapshot().get('gem-1')?.kind).toBe('invalid-key');
  });

  it('sends the pinned model first and the provider thinking level', async () => {
    saveCustomProviders([{ id: 'gem-1', name: 'Gemini', type: 'gemini', apiKey: 'AIza-test-key', model: 'gemini-pinned', thinkingLevel: 'minimal' }]);
    const fetchMock = answerAll();
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(words(3), 'ar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/models/gemini-pinned:generateContent');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
  });

  it('records one usage request per batch with the real token counts', async () => {
    vi.stubGlobal('fetch', answerAll());
    await prewarmProviderBatch(words(60), 'ar');
    const t = dailyUsageSink.totals();
    expect(t.requests).toBe(3);
    expect(t.inputTokens).toBe(300);
    expect(t.outputTokens).toBe(150);
    expect(t.chars).toBe(words(60).join('').length);
  });

  it('sends the source language it started with and caches under it, even if the project changes meanwhile', async () => {
    let prompt = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        prompt = JSON.parse(String(init?.body)).contents[0].parts[0].text;
        setActiveSourceLang('fr'); // another project opens while the request is in flight
        return geminiReply(sentTexts(init).map((t, id) => ({ id, text: `ترجمة ${t}` })));
      })
    );
    await prewarmProviderBatch(['Hello there friend', 'Good morning friend'], 'ar');
    expect(prompt).toContain('from English');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await suggestTranslation('Hello there friend', 'ar')).source).not.toBe('gemini'); // French project: nothing cached for it
    setActiveSourceLang('en');
    expect((await suggestTranslation('Hello there friend', 'ar')).source).toBe('gemini');
  });

  it('stops sending further batches once the project changes', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      setActiveSourceLang('fr');
      return geminiReply(sentTexts(init).map((t, id) => ({ id, text: `ترجمة ${t}` })));
    });
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(words(60), 'ar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache a reply under another provider when the provider changes during the request', async () => {
    saveCustomProviders([
      { id: 'gem-1', name: 'Gemini', type: 'gemini', apiKey: 'AIza-test-key' },
      { id: 'gem-2', name: 'Gemini 2', type: 'gemini', apiKey: 'AIza-other-key' },
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        setActiveProviderId('gem-2');
        return geminiReply(sentTexts(init).map((t, id) => ({ id, text: `ترجمة ${t}` })));
      })
    );
    await prewarmProviderBatch(['Hello there friend', 'Good morning friend'], 'ar');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await suggestTranslation('Hello there friend', 'ar')).source).not.toBe('gemini');
    setActiveProviderId('gem-1');
    expect((await suggestTranslation('Hello there friend', 'ar')).source).not.toBe('gemini');
  });
});
