// @vitest-environment jsdom
// Pins how the client sends bulk strings through the translation server (DeepL, OpenAI on the web, ...).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearTranslationCache,
  prewarmProviderBatch,
  saveCustomProviders,
  setActiveProviderId,
  setActiveSourceLang,
  suggestTranslation,
} from '../src/utils/translator';
import { dailyUsageSink } from '../src/utils/usageMeter';

const words = (n: number) => Array.from({ length: n }, (_, i) => `Sentence number ${i} here`);
const reply = (translations: Array<string | null>) => new Response(JSON.stringify({ translations }), { status: 200 });
const offline = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));

describe('prewarmProviderBatch through the server', () => {
  beforeEach(() => {
    clearTranslationCache();
    dailyUsageSink.reset();
    setActiveSourceLang('en');
    saveCustomProviders([{ id: 'srv-1', name: 'DeepL', type: 'deepl', apiKey: 'k' }]);
    setActiveProviderId('srv-1');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setActiveProviderId('google');
  });

  it('sends 120 plain strings as 3 requests (50, 50, 20) and fills the cache', async () => {
    const sizes: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      const texts = JSON.parse(String(init?.body)).texts as string[];
      sizes.push(texts.length);
      return reply(texts.map((t) => `ترجمة ${t}`));
    }));
    await prewarmProviderBatch(words(120), 'ar');
    expect(sizes).toEqual([50, 50, 20]);
    offline();
    expect((await suggestTranslation('Sentence number 119 here', 'ar')).text).toBe('ترجمة Sentence number 119 here');
  });

  it('stops at the first failed request, keeps what already answered and sends nothing more', async () => {
    let n = 0;
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => {
      n++;
      if (n === 2) return new Response('{}', { status: 500 });
      const texts = JSON.parse(String(init?.body)).texts as string[];
      return reply(texts.map((t) => `ترجمة ${t}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(words(120), 'ar');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    offline();
    expect((await suggestTranslation('Sentence number 0 here', 'ar')).source).toBe('deepl');
    expect((await suggestTranslation('Sentence number 60 here', 'ar')).source).not.toBe('deepl');
  });

  it('does not cache a polluted reply, an echo or an empty one, and cleans a label', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(['[ملاحظة] خطأ', 'Echo me please', null, '[ترجمة: حفظ جيد]', 'سليم'])));
    await prewarmProviderBatch(['Alpha one here', 'Echo me please', 'Gamma three here', 'Delta four here', 'Epsilon five here'], 'ar');
    offline();
    expect((await suggestTranslation('Alpha one here', 'ar')).source).not.toBe('deepl');
    expect((await suggestTranslation('Echo me please', 'ar')).source).not.toBe('deepl');
    expect((await suggestTranslation('Gamma three here', 'ar')).source).not.toBe('deepl');
    expect((await suggestTranslation('Delta four here', 'ar')).text).toBe('حفظ جيد');
    expect((await suggestTranslation('Epsilon five here', 'ar')).text).toBe('سليم');
  });

  it('records one usage request per answered request, counted only when the reply holds a translation', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      n++;
      const texts = JSON.parse(String(init?.body)).texts as string[];
      return n === 1 ? reply(texts.map((t) => `ترجمة ${t}`)) : reply(texts.map(() => null));
    }));
    await prewarmProviderBatch(words(100), 'ar');
    expect(dailyUsageSink.totals().requests).toBe(1);
  });

  it('makes no request when everything is cached, and nothing without a key', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => reply((JSON.parse(String(init?.body)).texts as string[]).map((t) => `ترجمة ${t}`))));
    await prewarmProviderBatch(words(3), 'ar');
    const again = vi.fn(async () => reply([]));
    vi.stubGlobal('fetch', again);
    await prewarmProviderBatch(words(3), 'ar');
    expect(again).not.toHaveBeenCalled();
    saveCustomProviders([{ id: 'srv-1', name: 'DeepL', type: 'deepl', apiKey: '' }]);
    clearTranslationCache();
    await prewarmProviderBatch(words(3), 'ar');
    expect(again).not.toHaveBeenCalled();
  });
});
