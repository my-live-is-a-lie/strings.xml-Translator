// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.doUnmock('../src/utils/nativeHttp');
});

describe('usage hook-up', () => {
  it('Gemini reports token counts for each reply', async () => {
    const { geminiTranslateDirect } = await import('../src/utils/geminiDirect');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'مرحبا' }] } }],
              usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 4, thoughtsTokenCount: 30 },
            }),
            { status: 200 }
          )
      )
    );
    const seen: Array<{ model: string; inputTokens?: number; outputTokens?: number; thinkingTokens?: number }> = [];
    await geminiTranslateDirect({ apiKey: 'k', sourceText: 'Hello', onUsage: (u) => seen.push(u) });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ inputTokens: 120, outputTokens: 4, thinkingTokens: 30 });
    expect(seen[0].model).toMatch(/gemini/i);
  });

  const mockOpenAi = (content: string) =>
    vi.doMock('../src/utils/nativeHttp', async (orig) => ({
      ...(await orig<typeof import('../src/utils/nativeHttp')>()),
      nativeFetch: vi.fn(async () => ({
        ok: true,
        status: 200,
        data: { choices: [{ message: { content } }], usage: { prompt_tokens: 55, completion_tokens: 6 } },
      })),
    }));

  it('OpenAI counts the tokens of a usable reply once', async () => {
    mockOpenAi('مرحبا');
    const { directCallProviderWithKey } = await import('../src/utils/directProviders');
    const { dailyUsageSink } = await import('../src/utils/usageMeter');
    const res = await directCallProviderWithKey('openai', 'sk-test', 'Hello', 'ar');
    expect(res.translatedText).toBeTruthy();
    expect(dailyUsageSink.totals()).toMatchObject({ requests: 1, inputTokens: 55, outputTokens: 6, chars: 5 });
  });

  it('OpenAI still counts the tokens of a reply that is rejected afterwards', async () => {
    mockOpenAi('مرحبا'); // drops the %1$s placeholder, so the structure check rejects it
    const { directCallProviderWithKey } = await import('../src/utils/directProviders');
    const { dailyUsageSink } = await import('../src/utils/usageMeter');
    await expect(directCallProviderWithKey('openai', 'sk-test', 'Hello %1$s', 'ar')).rejects.toThrow();
    expect(dailyUsageSink.totals()).toMatchObject({ requests: 1, inputTokens: 55, outputTokens: 6 });
  });
});
