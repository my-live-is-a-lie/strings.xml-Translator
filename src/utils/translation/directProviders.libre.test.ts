import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertSafeLibreBase,
  directCallProviderWithKey,
  directCheckLibreInstance,
  directTestProviderApiKey,
} from './directProviders';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = any;

/** Answers per URL path, so one stub can serve /languages, /frontend/settings and /translate. */
function stubRoutes(routes: Record<string, Response | (() => Response)>) {
  const fn = vi.fn(async (url: string, _init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const answer = routes[path];
    if (!answer) throw new Error(`unexpected request to ${path}`);
    return typeof answer === 'function' ? answer() : answer.clone();
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
const requested = (fn: ReturnType<typeof stubRoutes>) =>
  fn.mock.calls.map(([url]) => new URL(String(url)).pathname);
const bodyOf = (fn: ReturnType<typeof stubRoutes>, path: string): Body => {
  const call = fn.mock.calls.find(([url]) => new URL(String(url)).pathname === path);
  return call?.[1]?.body ? JSON.parse(String(call[1].body)) : undefined;
};

beforeEach(() => vi.stubGlobal('window', {}));
afterEach(() => vi.unstubAllGlobals());

const LANGUAGES = [
  { code: 'en', name: 'English', targets: ['ar', 'en', 'fr', 'pb'] },
  { code: 'ar', name: 'Arabic', targets: ['en', 'ar'] },
];

describe('directCheckLibreInstance: cancellation', () => {
  it('stops waiting as soon as the request is cancelled', async () => {
    // /languages never answers on its own; only the cancel can settle it.
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        const path = new URL(String(url)).pathname;
        if (path === '/languages') {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          });
        }
        return Promise.resolve(json(200, { apiKeys: false, charLimit: -1 }));
      })
    );

    const controller = new AbortController();
    const pending = directCheckLibreInstance('https://libre.example.com', controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
  });
});

describe('directCheckLibreInstance', () => {
  it('reads the language list and the settings, and translates nothing when keys are off', async () => {
    const fn = stubRoutes({
      '/languages': json(200, LANGUAGES),
      '/frontend/settings': json(200, { apiKeys: false, charLimit: 5000 }),
    });

    const info = await directCheckLibreInstance('https://libre.example.com');

    expect(requested(fn)).toEqual(['/languages', '/frontend/settings']);
    expect(info).toEqual({ targets: ['ar', 'en', 'fr', 'pb'], keysEnabled: false, charLimit: 5000 });
  });

  it('works on an instance with no settings endpoint (keys and limit stay unknown)', async () => {
    stubRoutes({
      '/languages': json(200, [{ code: 'en', name: 'English', targets: ['fr'] }]),
      '/frontend/settings': json(404, { error: 'Not found' }),
    });

    await expect(directCheckLibreInstance('https://libre.example.com')).resolves.toEqual({
      targets: ['fr'],
      keysEnabled: false,
      charLimit: -1,
    });
  });

  it('defaults to the public instance when the card has no URL', async () => {
    const fn = stubRoutes({ '/languages': json(200, LANGUAGES) });
    await directCheckLibreInstance(undefined);
    expect(String(fn.mock.calls[0][0])).toBe('https://libretranslate.com/languages');
  });

  it('refuses an unsafe URL before any request', async () => {
    const fn = stubRoutes({});
    await expect(directCheckLibreInstance('https://192.168.1.5')).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });

  it('keeps the instance explanation when the language list is refused', async () => {
    stubRoutes({ '/languages': json(403, { error: 'Banned' }) });
    await expect(directCheckLibreInstance('https://libre.example.com')).rejects.toMatchObject({
      kind: 'quota-or-limit',
    });
  });

  it('rejects an answer that is not a LibreTranslate language list', async () => {
    stubRoutes({ '/languages': json(200, { message: 'hello' }) });
    await expect(directCheckLibreInstance('https://libre.example.com')).rejects.toThrow(/language list/i);
  });
});

describe('directCheckLibreInstance: a typed key', () => {
  const ROUTES = {
    '/languages': json(200, LANGUAGES),
    '/frontend/settings': json(200, { apiKeys: true, charLimit: 2000 }),
  };

  it('sends one tiny translation with the key, into a language the instance offers', async () => {
    const fn = stubRoutes({ ...ROUTES, '/translate': json(200, { translatedText: 'حفظ' }) });

    await directCheckLibreInstance('https://libre.example.com', undefined, 'good-key');

    expect(requested(fn).filter((p) => p === '/translate')).toHaveLength(1);
    expect(bodyOf(fn, '/translate')).toMatchObject({ q: 'Save', source: 'en', target: 'ar', api_key: 'good-key' });
  });

  it('fails the check when the instance rejects the key, whatever status it uses', async () => {
    stubRoutes({ ...ROUTES, '/translate': json(400, { error: 'Invalid API key' }) });
    await expect(directCheckLibreInstance('https://libre.example.com', undefined, 'typo')).rejects.toMatchObject({
      kind: 'invalid-key',
    });
  });

  it('does not fail the check because the instance is busy or down', async () => {
    stubRoutes({ ...ROUTES, '/translate': json(429, { error: 'Slowdown: 30 per minute' }) });
    await expect(directCheckLibreInstance('https://libre.example.com', undefined, 'key')).resolves.toMatchObject({
      keysEnabled: true,
    });
    stubRoutes({ ...ROUTES, '/translate': json(500, { error: 'boom' }) });
    await expect(directCheckLibreInstance('https://libre.example.com', undefined, 'key')).resolves.toBeTruthy();
  });

  it('sends no translation when no key was typed, or the key is "none", and keys are off', async () => {
    const fn = stubRoutes({
      '/languages': json(200, LANGUAGES),
      '/frontend/settings': json(200, { apiKeys: false, charLimit: 2000 }),
    });
    await directCheckLibreInstance('https://libre.example.com', undefined, '');
    await directCheckLibreInstance('https://libre.example.com', undefined, 'none');
    expect(requested(fn)).not.toContain('/translate');
  });

  it('asks once without a key when the instance runs with keys, and fails when it refuses', async () => {
    const fn = stubRoutes({
      ...ROUTES,
      '/translate': json(400, { error: 'Visit https://portal.libretranslate.com to get an API key' }),
    });

    await expect(directCheckLibreInstance('https://libre.example.com', undefined, '')).rejects.toMatchObject({
      kind: 'provider-error',
      message: expect.stringContaining('requires an API key'),
    });
    expect(requested(fn).filter((p) => p === '/translate')).toHaveLength(1);
    expect(bodyOf(fn, '/translate')).not.toHaveProperty('api_key');
  });

  it('fails a 401 the same way, and passes when the keyless probe answers', async () => {
    stubRoutes({ ...ROUTES, '/translate': json(401, { error: 'Unauthorized' }) });
    await expect(directCheckLibreInstance('https://libre.example.com', undefined, 'none')).rejects.toMatchObject({
      kind: 'provider-error',
      message: expect.stringContaining('requires an API key'),
    });

    stubRoutes({ ...ROUTES, '/translate': json(200, { translatedText: 'Save' }) });
    await expect(directCheckLibreInstance('https://libre.example.com', undefined, '')).resolves.toMatchObject({
      keysEnabled: true,
    });
  });

  it('does not fail the keyless check because the instance is busy', async () => {
    stubRoutes({ ...ROUTES, '/translate': json(429, { error: 'Slowdown' }) });
    await expect(directCheckLibreInstance('https://libre.example.com', undefined, '')).resolves.toMatchObject({
      keysEnabled: true,
    });
  });
});

describe('directTestProviderApiKey: LibreTranslate', () => {
  it('verifies an instance without spending a translation, and reports its languages', async () => {
    const fn = stubRoutes({
      '/languages': json(200, LANGUAGES),
      '/frontend/settings': json(200, { apiKeys: false, charLimit: -1 }),
    });

    const result = await directTestProviderApiKey('libretranslate', '', 'https://libre.example.com');

    expect(requested(fn)).not.toContain('/translate');
    expect(result.success).toBe(true);
    expect(result.matched).toBe(true);
    expect(result.detectedType).toBe('libretranslate');
    expect(result.libreInstance?.targets).toEqual(['ar', 'en', 'fr', 'pb']);
  });

  it('lets an instance with no Arabic model be added, and says so', async () => {
    stubRoutes({
      '/languages': json(200, [{ code: 'en', name: 'English', targets: ['fr', 'de'] }]),
      '/frontend/settings': json(200, { apiKeys: false, charLimit: -1 }),
    });

    const result = await directTestProviderApiKey('libretranslate', '', 'https://libre.example.com');

    // The old check translated "Save" into Arabic, which such an instance answers with a 400.
    expect(result.success).toBe(true);
    expect(result.libreInstance?.targets).not.toContain('ar');
  });

  it('reports a wrong URL as a failure with the instance wording', async () => {
    stubRoutes({ '/languages': json(404, { error: 'Not found' }) });

    const result = await directTestProviderApiKey('libretranslate', '', 'https://not-lt.example.com');

    expect(result.success).toBe(false);
    expect(result.matched).toBe(false);
    // No category: the box shows the instance's own words (the message) rather than a generic line.
    expect(result.errorKind).toBeUndefined();
    expect(result.error).toContain('Not found');
  });
});

describe('directCallProviderWithKey: LibreTranslate', () => {
  const ok = () => json(200, { translatedText: 'مرحبا' });

  it('asks for Brazilian Portuguese as pb, not pt', async () => {
    const fn = stubRoutes({ '/translate': ok });
    await directCallProviderWithKey('libretranslate', '', 'Hello', 'pt-rBR', undefined, undefined, 'https://libre.example.com');
    expect(bodyOf(fn, '/translate').target).toBe('pb');
  });

  it('keeps the server text of a busy instance instead of a bare status', async () => {
    stubRoutes({ '/translate': json(429, { error: 'Slowdown: 30 per minute' }) });
    await expect(
      directCallProviderWithKey('libretranslate', '', 'Hello', 'ar', undefined, undefined, 'https://libre.example.com')
    ).rejects.toThrow(/Slowdown: 30 per minute/);
  });

  it('says the language is unsupported when the instance does', async () => {
    stubRoutes({ '/translate': json(400, { error: 'ar is not supported' }) });
    await expect(
      directCallProviderWithKey('libretranslate', '', 'Hello', 'ar', undefined, undefined, 'https://libre.example.com')
    ).rejects.toMatchObject({ kind: 'unsupported-language' });
    await expect(
      directCallProviderWithKey('libretranslate', '', 'Hello', 'ar', undefined, undefined, 'https://libre.example.com')
    ).rejects.toThrow(/ar is not supported/);
  });
});

describe('assertSafeLibreBase still guards the instance URL', () => {
  it('accepts a public https instance and rejects a private one', () => {
    expect(assertSafeLibreBase('https://libre.example.com/')).toBe('https://libre.example.com');
    expect(() => assertSafeLibreBase('https://localhost')).toThrow();
  });
});
