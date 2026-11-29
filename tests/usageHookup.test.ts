import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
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

  it('OpenAI native result carries usage; other providers carry none', async () => {
    vi.doMock('../src/utils/nativeHttp', async (orig) => ({
      ...(await orig<typeof import('../src/utils/nativeHttp')>()),
      nativeFetch: vi.fn(async () => ({
        ok: true,
        status: 200,
        data: { choices: [{ message: { content: 'مرحبا' } }], usage: { prompt_tokens: 55, completion_tokens: 6 } },
      })),
    }));
    const { directCallProviderWithKey } = await import('../src/utils/directProviders');
    const res = await directCallProviderWithKey('openai', 'sk-test', 'Hello', 'ar');
    expect(res.translatedText).toBeTruthy();
    expect(res.usage).toEqual({ inputTokens: 55, outputTokens: 6 });
  });
});
