// What the LibreTranslate provider is allowed to spend a request on: the instance's own limits.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getActiveProvider = vi.hoisted(() => vi.fn());
const testProviderApiKey = vi.hoisted(() => vi.fn());

vi.mock('./translatorCore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./translatorCore')>();
  return {
    ...actual,
    getActiveProvider,
    testProviderApiKey,
    serverProvidersAvailable: () => false,
    directProvidersAvailable: () => true,
  };
});

import { translateSingleSegment } from './translatorEngines';
import { addCustomProvider, getCustomProviders } from './translatorCore';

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
      return json(400, { error: 'not this engine' });
    })
  );
  return calls;
}

const askedTheInstance = (calls: string[]) => calls.some((u) => u.includes('lt.example.com'));

beforeEach(() => {
  vi.stubGlobal('window', {});
  getActiveProvider.mockReset();
  testProviderApiKey.mockReset();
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

describe('a stored language list that has gone stale', () => {
  /** Seeds a saved provider (so it can be updated) and selects it. */
  const savedProvider = (libreInstance: Record<string, unknown>) => {
    const saved = addCustomProvider({
      name: 'LibreTranslate',
      type: 'libretranslate',
      apiKey: 'none',
      folderId: 'https://lt.example.com',
      libreInstance: libreInstance as never,
    });
    getActiveProvider.mockReturnValue({ ...saved, apiKey: 'key', libreInstance });
    return saved.id;
  };
  const stored = (id: string) => getCustomProviders().find((p) => p.id === id)?.libreInstance;

  it('asks the instance once, and uses it when the language is there now', async () => {
    const calls = stubFetch();
    savedProvider({ targets: ['en', 'fr'], keysEnabled: true, charLimit: -1 });
    testProviderApiKey.mockResolvedValue({
      success: true,
      matched: true,
      libreInstance: { targets: ['en', 'fr', 'de'], keysEnabled: true, charLimit: -1 },
    });

    const result = await translateSingleSegment('Good night', 'en', 'de');

    expect(testProviderApiKey).toHaveBeenCalledTimes(1);
    expect(testProviderApiKey.mock.calls[0][0]).toBe('libretranslate');
    expect(testProviderApiKey.mock.calls[0][1]).toBe(''); // no key: the instance's own list, no translation
    expect(askedTheInstance(calls)).toBe(true);
    expect(result?.text).toBe('bonjour');
  });

  it('skips and remembers when the language is still missing', async () => {
    const calls = stubFetch();
    const id = savedProvider({ targets: ['en', 'fr'], keysEnabled: true, charLimit: -1 });
    testProviderApiKey.mockResolvedValue({
      success: true,
      matched: true,
      libreInstance: { targets: ['en', 'fr'], keysEnabled: true, charLimit: -1 },
    });

    await translateSingleSegment('Good night', 'en', 'de');

    expect(askedTheInstance(calls)).toBe(false);
    expect(testProviderApiKey).toHaveBeenCalledTimes(1);
    expect(stored(id)?.recheckedTargets).toEqual(['de']);
  });

  it('does not ask a second time for the same instance and language', async () => {
    stubFetch();
    savedProvider({ targets: ['en', 'fr'], keysEnabled: true, charLimit: -1, recheckedTargets: ['de'] });
    testProviderApiKey.mockResolvedValue({ success: true, matched: true, libreInstance: { targets: ['en', 'fr'] } });

    await translateSingleSegment('See you tomorrow', 'en', 'de');

    expect(testProviderApiKey).not.toHaveBeenCalled();
  });

  it('skips without recording anything when the check itself fails, and retries once per session', async () => {
    const calls = stubFetch();
    const id = savedProvider({ targets: ['en', 'fr'], keysEnabled: true, charLimit: -1 });
    testProviderApiKey.mockRejectedValue(new Error('network down'));

    await translateSingleSegment('Good night', 'en', 'de');
    await translateSingleSegment('Good morning again', 'en', 'de');

    expect(askedTheInstance(calls)).toBe(false);
    expect(testProviderApiKey).toHaveBeenCalledTimes(1); // not once per string
    expect(stored(id)?.recheckedTargets).toBeUndefined();
  });
});
