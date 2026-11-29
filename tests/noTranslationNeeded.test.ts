// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noTranslationNeeded } from '../src/utils/noTranslationNeeded';
import { ANDROID_LOCALIZATION_DICTIONARY } from '../src/utils/glossary';
import { validatePlaceholders } from '../src/utils/placeholderCheck';
import { clearTranslationCache, prewarmProviderBatch, saveCustomProviders, setActiveProviderId, suggestTranslation } from '../src/utils/translator';

describe('noTranslationNeeded', () => {
  it.each([
    '123',
    '12:30',
    '50%%',
    '%1$s',
    '%1$s / %2$d',
    '{count}',
    '{a} {b}',
    '<b></b>',
    '&amp;',
    '\\n',
    '…',
    '\\u2026',
    '— —',
    '(1)',
    '3.14 × 2',
    '@string/app_name',
    'someone@example.com',
    'https://example.com/a?b=1',
    'www.example.com',
    '   ',
  ])('skips %j', (s) => expect(noTranslationNeeded(s)).toBe(true));

  it.each([
    'Save',
    'مرحبا',
    '你好',
    '%1$s items',
    '3 items',
    '<b>Hello</b>',
    'Email me at someone@example.com',
    'Visit https://example.com now',
    '{count, plural, one {1} other {2}}',
    '{n, select, a {1} other {2}}',
    'é',
    '\\u00e9\\u00e9',
    '\\u0645',
  ])('keeps %j', (s) => expect(noTranslationNeeded(s)).toBe(false));
});

describe('guard in suggestTranslation', () => {
  beforeEach(() => clearTranslationCache());
  afterEach(() => vi.unstubAllGlobals());

  it('returns a no-letter string unchanged without any request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await suggestTranslation('  12:30 %1$s  ', 'ar');
    expect(res.text).toBe('  12:30 %1$s  ');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('prewarmProviderBatch skip', () => {
  beforeEach(() => {
    clearTranslationCache();
    saveCustomProviders([{ id: 'deepl-skip', name: 'DeepL', type: 'deepl', apiKey: 'k' }]);
    setActiveProviderId('deepl-skip');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setActiveProviderId('google');
  });

  it('sends only the sentence to the provider', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const texts = JSON.parse(String(init?.body)).texts as string[];
      return new Response(JSON.stringify({ translations: texts.map((t) => `ترجمة ${t}`) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(['100%', 'someone@example.com', '12:30', 'https://example.com/a', '2024', 'Hello there friend', 'Good morning everyone'], 'ar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.texts).toEqual(['Hello there friend', 'Good morning everyone']);
  });

  it('makes no request when every string is skipped', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await prewarmProviderBatch(['12:30', 'https://example.com/a', '2024'], 'ar');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('glossary dictionary', () => {
  it('every value keeps its key placeholders', () => {
    const bad: string[] = [];
    for (const [key, langs] of Object.entries(ANDROID_LOCALIZATION_DICTIONARY)) {
      for (const [lang, value] of Object.entries(langs)) {
        if (!validatePlaceholders(key, value, lang).valid) bad.push(`${key} -> ${lang}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
