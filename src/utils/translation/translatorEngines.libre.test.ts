// What the LibreTranslate provider is allowed to spend a request on: the instance's own limits.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getActiveProvider = vi.hoisted(() => vi.fn());

vi.mock('./translatorCore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./translatorCore')>();
  return {
    ...actual,
    getActiveProvider,
    serverProvidersAvailable: () => false,
    directProvidersAvailable: () => true,
  };
});

import { translateSingleSegment } from './translatorEngines';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const libreProvider = (overrides: Record<string, unknown> = {}) => ({
  id: 'lt-1',
  type: 'libretranslate',
  name: 'LibreTranslate',
  apiKey: 'key',
  folderId: 'https://lt.example.com',
  isBuiltIn: false,
  libreInstance: { targets: ['en', 'fr'], keysEnabled: true, charLimit: 2000 },
  ...overrides,
});

/** Records every request and answers the instance; other engines fail so nothing else can pass for it. */
function stubFetch() {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('lt.example.com')) return json(200, { translatedText: 'bonjour' });
      return json(500, { error: 'not this engine' });
    })
  );
  return calls;
}

const askedTheInstance = (calls: string[]) => calls.some((u) => u.includes('lt.example.com'));

beforeEach(() => {
  vi.stubGlobal('window', {});
  getActiveProvider.mockReset();
});

afterEach(() => vi.unstubAllGlobals());

describe('a LibreTranslate instance that does not offer the target language', () => {
  it('is skipped, so no request is spent on a language it will refuse', async () => {
    const calls = stubFetch();
    getActiveProvider.mockReturnValue(libreProvider());

    const result = await translateSingleSegment('Hello there', 'en', 'de');

    expect(askedTheInstance(calls)).toBe(false);
    expect(result?.source).not.toBe('libretranslate');
  });

  it('is used when the target really is in its list', async () => {
    const calls = stubFetch();
    getActiveProvider.mockReturnValue(libreProvider());

    const result = await translateSingleSegment('Good morning', 'en', 'fr');

    expect(askedTheInstance(calls)).toBe(true);
    expect(result?.text).toBe('bonjour');
  });
});

describe('a text longer than the instance limit', () => {
  it('is skipped instead of sent as a request that must fail', async () => {
    const calls = stubFetch();
    getActiveProvider.mockReturnValue(libreProvider({ libreInstance: { targets: ['en', 'fr'], keysEnabled: true, charLimit: 5 } }));

    await translateSingleSegment('Good evening', 'en', 'fr');

    expect(askedTheInstance(calls)).toBe(false);
  });

  it('is sent when the instance sets no limit', async () => {
    const calls = stubFetch();
    getActiveProvider.mockReturnValue(libreProvider({ libreInstance: { targets: ['en', 'fr'], keysEnabled: true, charLimit: -1 } }));

    const result = await translateSingleSegment('See you soon', 'en', 'fr');

    expect(askedTheInstance(calls)).toBe(true);
    expect(result?.text).toBe('bonjour');
  });
});
