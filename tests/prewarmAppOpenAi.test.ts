// @vitest-environment jsdom
// The Android app without a server: OpenAI bulk strings go straight from the device in groups.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const words = (n: number) => Array.from({ length: n }, (_, i) => `Sentence number ${i} here`);
const okReply = (body: unknown) => {
  const ids = (JSON.parse((body as { messages: Array<{ content: string }> }).messages[1].content.split('Input:\n')[1]) as Array<{ id: number; text: string }>);
  return {
    ok: true,
    status: 200,
    data: {
      choices: [{ message: { content: JSON.stringify({ translations: ids.map((x) => ({ id: x.id, text: `ترجمة ${x.text}` })) }) } }],
      usage: { prompt_tokens: 1000, completion_tokens: 200 },
    },
  };
};

async function setup(nativeFetch: (url: string, o: { data: unknown }) => Promise<unknown>) {
  vi.resetModules();
  vi.doMock('../src/utils/nativeHttp', async (orig) => ({
    ...(await orig<typeof import('../src/utils/nativeHttp')>()),
    nativeFetch: vi.fn(nativeFetch),
  }));
  const t = await import('../src/utils/translator');
  const u = await import('../src/utils/usageMeter');
  // Set after the imports: loading the Capacitor package replaces window.Capacitor.
  (window as unknown as { Capacitor: unknown }).Capacitor = { isNativePlatform: () => true };
  t.clearTranslationCache();
  u.dailyUsageSink.reset();
  t.setActiveSourceLang('en');
  t.saveCustomProviders([{ id: 'oa-1', name: 'OpenAI', type: 'openai', apiKey: 'sk-test' }]);
  t.setActiveProviderId('oa-1');
  return { t, u, nf: (await import('../src/utils/nativeHttp')).nativeFetch as unknown as ReturnType<typeof vi.fn> };
}

describe('prewarmProviderBatch: OpenAI straight from the app', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    vi.doUnmock('../src/utils/nativeHttp');
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('sends 60 plain strings as 3 requests (25, 25, 10), caches them and counts the real tokens', async () => {
    const sizes: number[] = [];
    const { t, u, nf } = await setup(async (_url, o) => {
      const r = okReply(o.data);
      sizes.push((r.data.choices[0].message.content.match(/"id"/g) || []).length);
      return r;
    });
    await t.prewarmProviderBatch(words(60), 'ar');
    expect(sizes).toEqual([25, 25, 10]);
    expect(nf).toHaveBeenCalledTimes(3);
    expect(u.dailyUsageSink.totals()).toMatchObject({ requests: 3, inputTokens: 3000, outputTokens: 600 });
    nf.mockClear();
    expect((await t.suggestTranslation('Sentence number 59 here', 'ar')).text).toBe('ترجمة Sentence number 59 here');
    expect(nf).not.toHaveBeenCalled();
  });

  it('stops at the first failed request and keeps the answered groups', async () => {
    let n = 0;
    const { t, nf } = await setup(async (_url, o) => (++n === 2 ? { ok: false, status: 500, data: {} } : okReply(o.data)));
    await t.prewarmProviderBatch(words(60), 'ar');
    expect(nf).toHaveBeenCalledTimes(2);
  });

  it('sends nothing for a single plain string', async () => {
    const { t, nf } = await setup(async (_url, o) => okReply(o.data));
    await t.prewarmProviderBatch(['Hello there friend'], 'ar');
    expect(nf).not.toHaveBeenCalled();
  });
});
