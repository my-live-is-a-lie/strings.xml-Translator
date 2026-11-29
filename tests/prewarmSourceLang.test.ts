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

describe('prewarmProviderBatch and the source language', () => {
  beforeEach(() => {
    clearTranslationCache();
    setActiveSourceLang('en');
    saveCustomProviders([{ id: 'deepl-src', name: 'DeepL', type: 'deepl', apiKey: 'k' }]);
    setActiveProviderId('deepl-src');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setActiveSourceLang('en');
    setActiveProviderId('google');
  });

  it('sends the source language it started with and caches under that language, even if the project changes meanwhile', async () => {
    let sentSourceLang: string | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        sentSourceLang = body.sourceLang;
        setActiveSourceLang('fr'); // another project opens while the request is in flight
        return new Response(JSON.stringify({ translations: (body.texts as string[]).map((t) => `ترجمة ${t}`) }), { status: 200 });
      })
    );
    await prewarmProviderBatch(['Hello there friend', 'Good morning everyone'], 'ar');
    expect(sentSourceLang).toBe('en');

    // Nothing may be reachable for the French project: the reply belongs to the English one.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await suggestTranslation('Hello there friend', 'ar')).source).not.toBe('deepl');

    // Back on the English project the cached batch reply is used without a request.
    setActiveSourceLang('en');
    const hit = await suggestTranslation('Hello there friend', 'ar');
    expect(hit.source).toBe('deepl');
    expect(hit.text).toBe('ترجمة Hello there friend');
  });

  it('stops sending further chunks once the project changes', async () => {
    const texts = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} here`);
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      setActiveSourceLang('fr');
      const body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ translations: (body.texts as string[]).map((t) => `ترجمة ${t}`) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(texts, 'ar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache a reply under another provider when the provider changes during the request', async () => {
    saveCustomProviders([
      { id: 'deepl-src', name: 'DeepL', type: 'deepl', apiKey: 'k1' },
      { id: 'deepl-other', name: 'DeepL', type: 'deepl', apiKey: 'k2' },
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        setActiveProviderId('deepl-other');
        const body = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ translations: (body.texts as string[]).map((t) => `ترجمة ${t}`) }), { status: 200 });
      })
    );
    await prewarmProviderBatch(['Hello there friend', 'Good morning everyone'], 'ar');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await suggestTranslation('Hello there friend', 'ar')).source).not.toBe('deepl');
  });
});
