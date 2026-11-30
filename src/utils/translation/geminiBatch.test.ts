import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiHttpError } from '../../shared/providerErrors';
import {
  GEMINI_BATCH_DEFAULT_MODELS,
  GEMINI_BATCH_MAX_CHARS,
  GEMINI_BATCH_MAX_TEXTS,
  GeminiBatchFormatError,
  acceptBatchText,
  geminiTranslateBatch,
  isBatchSafe,
  parseBatchReply,
  selectBatchable,
  splitIntoBatches,
} from './geminiBatch';

const reply = (items: Array<{ id: number; text: unknown }> | string, extra: object = {}) =>
  new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: typeof items === 'string' ? items : JSON.stringify(items) }] } }],
      ...extra,
    }),
    { status: 200 }
  );
const failure = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), { status });

const modelOf = (url: unknown) => /models\/([^:]+):/.exec(String(url))?.[1];
const bodyOf = (init: unknown) => JSON.parse(String((init as RequestInit).body));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isBatchSafe / selectBatchable', () => {
  it('accepts plain text and rejects anything with syntax the batch cannot protect', () => {
    expect(isBatchSafe('Save changes')).toBe(true);
    for (const bad of ['Hello %s', '100%', 'a\\nb', '<b>x</b>', 'say "hi"', 'a {name}', 'a [b]', 'x@y', 'two\nlines', ' padded', 'padded ']) {
      expect(isBatchSafe(bad), bad).toBe(false);
    }
    expect(isBatchSafe('')).toBe(false);
    expect(isBatchSafe(42)).toBe(false);
  });

  it('rejects strings with no translatable letter and strings over the character cap', () => {
    expect(isBatchSafe('12:30')).toBe(false);
    expect(isBatchSafe('https://example.com')).toBe(false);
    expect(isBatchSafe('a'.repeat(GEMINI_BATCH_MAX_CHARS))).toBe(true);
    expect(isBatchSafe('a'.repeat(GEMINI_BATCH_MAX_CHARS + 1))).toBe(false);
  });

  it('dedupes and keeps first-seen order', () => {
    expect(selectBatchable(['Open', 'Close', 'Open', '12', 'Hello %s', 'Close', 'Next'])).toEqual(['Open', 'Close', 'Next']);
  });
});

describe('splitIntoBatches', () => {
  it('cuts at 25 strings', () => {
    const texts = Array.from({ length: 60 }, (_, i) => `Word${i}`);
    const batches = splitIntoBatches(texts);
    expect(batches.map((b) => b.length)).toEqual([25, 25, 10]);
    expect(batches.flat()).toEqual(texts);
    expect(GEMINI_BATCH_MAX_TEXTS).toBe(25);
  });

  it('cuts at 5,000 characters', () => {
    const texts = ['a'.repeat(2000), 'b'.repeat(2000), 'c'.repeat(2000), 'd'.repeat(500)];
    expect(splitIntoBatches(texts).map((b) => b.length)).toEqual([2, 2]);
    // exactly at the cap stays together
    expect(splitIntoBatches(['a'.repeat(2500), 'b'.repeat(2500)]).length).toBe(1);
    expect(splitIntoBatches(['a'.repeat(2500), 'b'.repeat(2501)]).length).toBe(2);
  });

  it('handles empty input and never loses a string', () => {
    expect(splitIntoBatches([])).toEqual([]);
    expect(splitIntoBatches(['x'.repeat(5000), 'y']).flat()).toEqual(['x'.repeat(5000), 'y']);
  });
});

describe('parseBatchReply', () => {
  it('maps entries by id, whatever the order', () => {
    expect(parseBatchReply('[{"id":1,"text":"b"},{"id":0,"text":"a"}]', 2)).toEqual(['a', 'b']);
  });

  it('leaves null for missing, unknown, non-integer and non-string entries', () => {
    expect(parseBatchReply('[{"id":0,"text":"a"},{"id":7,"text":"z"},{"id":-1,"text":"z"},{"id":1.5,"text":"z"},{"id":2,"text":5}]', 4)).toEqual([
      'a',
      null,
      null,
      null,
    ]);
  });

  it('nulls an id that appears twice', () => {
    expect(parseBatchReply('[{"id":0,"text":"a"},{"id":0,"text":"other"},{"id":1,"text":"b"}]', 2)).toEqual([null, 'b']);
  });

  it('ignores junk entries and accepts a fenced reply', () => {
    expect(parseBatchReply('```json\n[null,"x",{"id":0,"text":"a"}]\n```', 1)).toEqual(['a']);
  });

  it('unwraps a { translations: [...] } object, but not an object without that list', () => {
    expect(parseBatchReply('{"translations":[{"id":1,"text":"b"},{"id":0,"text":"a"}]}', 2)).toEqual(['a', 'b']);
    expect(() => parseBatchReply('{"translations":"x"}', 1)).toThrow(GeminiBatchFormatError);
  });

  it('throws a format error for invalid JSON or a non-array', () => {
    expect(() => parseBatchReply('not json', 1)).toThrow(GeminiBatchFormatError);
    expect(() => parseBatchReply('{"id":0,"text":"a"}', 1)).toThrow(GeminiBatchFormatError);
  });
});

describe('acceptBatchText', () => {
  it('trims a good reply', () => {
    expect(acceptBatchText('Save', '  حفظ ', 'ar')).toBe('حفظ');
  });

  it('rejects empty, non-string and polluted replies', () => {
    expect(acceptBatchText('Save', '', 'ar')).toBeNull();
    expect(acceptBatchText('Save', '   ', 'ar')).toBeNull();
    expect(acceptBatchText('Save', null, 'ar')).toBeNull();
    expect(acceptBatchText('Save', '[ترجمة المصطلح: حفظ]', 'ar')).toBeNull();
    expect(acceptBatchText('Save', 'حفظ [note]', 'ar')).toBeNull();
    expect(acceptBatchText('Save', 'INVALID TARGET LANGUAGE', 'ar')).toBeNull();
  });

  it('rejects a reply that adds syntax the plain source never had', () => {
    for (const bad of ['حفظ\nالتغييرات', 'حفظ\rx', 'حفظ 100%', 'حفظ <b>x</b>', 'حفظ \\n', 'حفظ "x"', 'حفظ @x', 'حفظ {x}', 'حفظ [x]']) {
      expect(acceptBatchText('Save changes', bad, 'ar'), bad).toBeNull();
    }
    expect(acceptBatchText("Don't save", "لا تحفظ يا 'صديقي'", 'ar')).toBe("لا تحفظ يا 'صديقي'");
    expect(acceptBatchText('Save & close', 'حفظ & إغلاق', 'ar')).toBe('حفظ & إغلاق');
  });

  it('rejects a reply that adds a placeholder the source does not have', () => {
    expect(acceptBatchText('Save', 'حفظ %s', 'ar')).toBeNull();
    expect(acceptBatchText('Save', 'حفظ {name}', 'ar')).toBeNull();
  });
});

describe('geminiTranslateBatch', () => {
  const base = { apiKey: 'key', targetLang: 'ar', targetLocaleName: 'Arabic' };

  it('sends one request for the whole batch and returns the translations in order', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      reply([
        { id: 1, text: 'إغلاق' },
        { id: 0, text: 'فتح' },
      ])
    );
    vi.stubGlobal('fetch', fetchMock);
    const out = await geminiTranslateBatch({ ...base, texts: ['Open', 'Close'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(out.translations).toEqual(['فتح', 'إغلاق']);
    expect(out.model).toBe(GEMINI_BATCH_DEFAULT_MODELS[0]);
    const body = bodyOf(fetchMock.mock.calls[0][1]);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    const prompt = body.contents[0].parts[0].text as string;
    expect(prompt).toContain('"id":0');
    expect(prompt).toContain('Open');
    expect(prompt).toContain('Close');
    expect(prompt).toContain('Arabic (ar)');
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ 'x-goog-api-key': 'key' });
  });

  it('does nothing for an empty batch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await geminiTranslateBatch({ ...base, texts: [] })).toEqual({ translations: [], model: '' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the good texts and returns null for the bad or missing ones', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        reply([
          { id: 0, text: 'فتح' },
          { id: 1, text: 'إغلاق %s' }, // adds a placeholder
          // id 2 missing
          { id: 3, text: '' },
          { id: 4, text: 'التالي' },
        ])
      )
    );
    const out = await geminiTranslateBatch({ ...base, texts: ['Open', 'Close', 'Skip', 'Back', 'Next'] });
    expect(out.translations).toEqual(['فتح', null, null, null, 'التالي']);
  });

  it('never races models: one request at a time, a short list, in order', async () => {
    const calls: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(modelOf(url) as string);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return failure(503, 'overloaded');
      })
    );
    await expect(geminiTranslateBatch({ ...base, texts: ['Open'], model: 'pinned-model' })).rejects.toBeInstanceOf(GeminiHttpError);
    expect(calls).toEqual(['pinned-model', ...GEMINI_BATCH_DEFAULT_MODELS]);
    expect(maxInFlight).toBe(1);
  });

  it('uses the caller\'s candidate list instead of the default', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(modelOf(url) as string);
        return failure(404, 'models/x is not found');
      })
    );
    await expect(geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2', 'm3'] })).rejects.toBeInstanceOf(GeminiHttpError);
    expect(calls).toEqual(['m1', 'm2', 'm3']);
  });

  it('does not repeat the pinned model when it is also in the list', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(modelOf(url) as string);
        return failure(503, 'overloaded');
      })
    );
    await expect(
      geminiTranslateBatch({ ...base, texts: ['Open'], model: 'm1', candidateModels: ['m1', 'm2'] })
    ).rejects.toBeInstanceOf(GeminiHttpError);
    expect(calls).toEqual(['m1', 'm2']);
  });

  it('fails over to the next model when the first is overloaded, gone, over its model quota, or answers broken JSON', async () => {
    const scenarios: Array<() => Response> = [
      () => failure(503, 'overloaded'),
      () => failure(404, 'models/x is not found'),
      () => failure(429, 'Quota exceeded for metric: generate_requests_per_model_per_day, limit: 0, model: m1'),
      () => reply('this is not json'),
      () => reply('{"not":"a list"}'),
      () => new Response(JSON.stringify({ candidates: [] }), { status: 200 }),
    ];
    for (const first of scenarios) {
      const calls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          calls.push(modelOf(url) as string);
          return calls.length === 1 ? first() : reply([{ id: 0, text: 'فتح' }]);
        })
      );
      const out = await geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] });
      expect(out).toEqual({ translations: ['فتح'], model: 'm2' });
      expect(calls).toEqual(['m1', 'm2']);
    }
  });

  it('stops at once on a key problem and does not try other models', async () => {
    const fetchMock = vi.fn().mockResolvedValue(failure(400, 'API key not valid. Please pass a valid API key.'));
    vi.stubGlobal('fetch', fetchMock);
    const err = await geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] }).catch((e) => e);
    expect(err).toBeInstanceOf(GeminiHttpError);
    expect((err as GeminiHttpError).keyProblem).toBe('invalid-key');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces a key-wide quota problem even when a later model fails differently', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n++;
        return failure(429, 'Quota exceeded for metric: generate_requests_per_project_per_day');
      })
    );
    const err = await geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] }).catch((e) => e);
    expect((err as GeminiHttpError).keyProblem).toBe('quota-exhausted');
    expect(n).toBe(1);
  });

  it('reports a model quota when every model hit its own quota', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => failure(429, 'You exceeded your current quota, please check your plan and billing details'))
    );
    const err = await geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] }).catch((e) => e);
    expect(err).toBeInstanceOf(GeminiHttpError);
    expect((err as GeminiHttpError).modelQuota).toBe(true);
    expect((err as GeminiHttpError).keyProblem).toBeNull();
  });

  it('throws other client errors without failing over', async () => {
    const fetchMock = vi.fn().mockResolvedValue(failure(400, 'Invalid JSON payload'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] })).rejects.toBeInstanceOf(GeminiHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails over after a network error', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n++;
        if (n === 1) throw new TypeError('Failed to fetch');
        return reply([{ id: 0, text: 'فتح' }]);
      })
    );
    const out = await geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] });
    expect(out.translations).toEqual(['فتح']);
    expect(n).toBe(2);
  });

  it('passes the abort signal to the request and stops when the user cancels', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const p = geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'], signal: controller.signal });
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1); // no failover after a cancel
  });

  it('does not fail over when a network error arrives after the user cancelled', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => {
      controller.abort();
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'], signal: controller.signal })
    ).rejects.toBeInstanceOf(TypeError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not send anything when the signal is already aborted', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    controller.abort();
    await expect(geminiTranslateBatch({ ...base, texts: ['Open'], signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the thinking level when set and reports usage once per reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      reply([{ id: 0, text: 'فتح' }], { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 2 } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const onUsage = vi.fn();
    await geminiTranslateBatch({ ...base, texts: ['Open'], thinkingLevel: 'minimal', onUsage });
    expect(bodyOf(fetchMock.mock.calls[0][1]).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(onUsage).toHaveBeenCalledTimes(1);
    expect(onUsage).toHaveBeenCalledWith({ model: GEMINI_BATCH_DEFAULT_MODELS[0], inputTokens: 10, outputTokens: 4, thinkingTokens: 2 });
  });

  it('retries once without the thinking setting when the model rejects it with a 400', async () => {
    const bodies: Array<{ generationConfig: { thinkingConfig?: unknown } }> = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      return body.generationConfig.thinkingConfig
        ? failure(400, 'Invalid value at thinking_config.thinking_level: minimal')
        : reply([{ id: 0, text: 'فتح' }]);
    });
    vi.stubGlobal('fetch', fetchMock);
    const out = await geminiTranslateBatch({ ...base, texts: ['Open'], thinkingLevel: 'minimal', candidateModels: ['m1', 'm2'] });
    expect(out).toEqual({ translations: ['فتح'], model: 'm1' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(bodies[1].generationConfig.thinkingConfig).toBeUndefined();
  });

  it('does not retry a 400 that is not about thinking, nor one with no thinking setting', async () => {
    const fetchMock = vi.fn(async () => failure(400, 'Invalid JSON payload'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(geminiTranslateBatch({ ...base, texts: ['Open'], thinkingLevel: 'minimal', candidateModels: ['m1'] })).rejects.toBeInstanceOf(GeminiHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const second = vi.fn(async () => failure(400, 'thinking is odd'));
    vi.stubGlobal('fetch', second);
    await expect(geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1'] })).rejects.toBeInstanceOf(GeminiHttpError);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('gives a clear message for a bad key, an expired key and an exhausted key quota', async () => {
    const cases: Array<[number, string, RegExp]> = [
      [401, '', /invalid or disabled/],
      [400, 'API key not valid. Please pass a valid API key.', /invalid or disabled/],
      [403, 'API key expired. Please renew the API key.', /^Gemini: انتهت صلاحية المفتاح \/ The API key expired$/],
      [429, 'Quota exceeded for metric: generate_requests_per_project_per_day', /quota or credit is exhausted/],
    ];
    for (const [status, msg, re] of cases) {
      vi.stubGlobal('fetch', vi.fn(async () => (msg ? failure(status, msg) : new Response('{}', { status }))));
      const err = await geminiTranslateBatch({ ...base, texts: ['Open'] }).catch((e) => e);
      expect((err as Error).message).toMatch(re);
      expect((err as GeminiHttpError).keyProblem).not.toBeNull();
    }
  });

  it('fails over after a timeout on the first model', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n++;
        if (n === 1) throw new DOMException('timed out', 'TimeoutError');
        return reply([{ id: 0, text: 'فتح' }]);
      })
    );
    const out = await geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] });
    expect(out).toEqual({ translations: ['فتح'], model: 'm2' });
  });

  it('treats a reply cut off by the token limit as a bad reply and tries the next model', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n++;
        return n === 1 ? reply('[{"id":0,"text":"فتح"},{"id":1,"te') : reply([{ id: 0, text: 'فتح' }, { id: 1, text: 'إغلاق' }]);
      })
    );
    const out = await geminiTranslateBatch({ ...base, texts: ['Open', 'Close'], candidateModels: ['m1', 'm2'] });
    expect(out).toEqual({ translations: ['فتح', 'إغلاق'], model: 'm2' });
  });

  it('leaves the thinking setting out when auto', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply([{ id: 0, text: 'فتح' }]));
    vi.stubGlobal('fetch', fetchMock);
    await geminiTranslateBatch({ ...base, texts: ['Open'], thinkingLevel: 'auto' });
    expect(bodyOf(fetchMock.mock.calls[0][1]).generationConfig.thinkingConfig).toBeUndefined();
  });

  it('fails over after an AbortError that the user did not cause (the request timer fired)', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (++n === 1) throw new DOMException('aborted', 'AbortError');
        return reply([{ id: 0, text: 'فتح' }]);
      })
    );
    const out = await geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'] });
    expect(out.model).toBe('m2');
  });

  it('stops at once when the user cancels mid-request, without trying the next model', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2'], signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not start a third model when two slow ones already used the call\'s time', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => {
        vi.advanceTimersByTime(60000);
        throw new DOMException('timed out', 'TimeoutError');
      });
      vi.stubGlobal('fetch', fetchMock);
      await expect(
        geminiTranslateBatch({ ...base, texts: ['Open'], candidateModels: ['m1', 'm2', 'm3'] })
      ).rejects.toMatchObject({ name: 'TimeoutError' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
