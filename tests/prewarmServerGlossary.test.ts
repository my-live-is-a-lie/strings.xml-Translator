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

describe('server batch prewarm and the glossary', () => {
  beforeEach(() => {
    clearTranslationCache();
    setActiveSourceLang('en');
    saveCustomProviders([{ id: 'deepl-gl', name: 'DeepL', type: 'deepl', apiKey: 'k' }]);
    setActiveProviderId('deepl-gl');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setActiveProviderId('google');
  });

  it('does not send a glossary term to the batch and keeps its glossary translation', async () => {
    const sent: string[][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        sent.push(body.texts as string[]);
        return new Response(JSON.stringify({ translations: (body.texts as string[]).map((t) => `ترجمة خاطئة ${t}`) }), { status: 200 });
      })
    );
    await prewarmProviderBatch(['Cancel', 'Hello there friend', 'Another plain sentence'], 'ar');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual(['Hello there friend', 'Another plain sentence']);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const gl = await suggestTranslation('Cancel', 'ar');
    expect(gl.source).toBe('glossary');
    expect(gl.text).not.toContain('خاطئة');
    expect((await suggestTranslation('Hello there friend', 'ar')).source).toBe('deepl');
  });

  it('matches a glossary term regardless of letter case', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ translations: (body.texts as string[]).map((t) => `x ${t}`) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(['cancel', 'CANCEL'], 'ar');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
