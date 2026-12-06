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
    const { geminiTranslateDirect } = await import('./geminiDirect');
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
});
