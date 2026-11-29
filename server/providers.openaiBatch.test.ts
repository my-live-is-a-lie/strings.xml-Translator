import { afterEach, describe, expect, it, vi } from 'vitest';
import { translateBatch } from './providers';

afterEach(() => vi.unstubAllGlobals());

type Body = { messages: Array<{ role: string; content: string }>; response_format?: { type?: string }; model?: string };
const bodies = (fn: ReturnType<typeof vi.fn>) =>
  fn.mock.calls.map((c) => JSON.parse(String(((c as unknown as [string, { body: string }])[1]).body)) as Body);

/** Answers a batch request with `ترجمة <text>` for each item in its prompt, and a plain reply to a single-string request. */
function stubOpenAI(opts: { drop?: number[]; reply?: (content: string) => string; status?: number; failOnCall?: number; failStatus?: number } = {}) {
  let call = 0;
  const fn = vi.fn(async (_url: string, init?: RequestInit) => {
    call++;
    if (opts.failOnCall === call) return new Response('{}', { status: opts.failStatus ?? 429 });
    if (opts.status) return new Response('{}', { status: opts.status });
    const body = JSON.parse(String(init?.body)) as Body;
    const user = body.messages[1].content;
    const m = user.match(/Input:\n(\[.*\])\s*$/s);
    if (!m) return new Response(JSON.stringify({ choices: [{ message: { content: `مفرد ${user.split(':\n').pop()}` } }] }), { status: 200 });
    const items = JSON.parse(m[1]) as Array<{ id: number; text: string }>;
    const content = opts.reply
      ? opts.reply(user)
      : JSON.stringify({ translations: items.filter((it) => !opts.drop?.includes(it.id)).map((it) => ({ id: it.id, text: `ترجمة ${it.text}` })) });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('translateBatch for OpenAI sends one request per batch', () => {
  it('translates 60 plain strings in 3 requests (25 + 25 + 10), in order', async () => {
    const fn = stubOpenAI();
    const texts = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} here`);
    const out = await translateBatch('openai', 'sk-x', texts, 'ar');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(out).toEqual(texts.map((t) => `ترجمة ${t}`));
    const b = bodies(fn);
    expect(b[0].response_format?.type).toBe('json_schema');
    expect(b[0].model).toBe('gpt-4o-mini');
  });

  it('splits a request at 5,000 characters', async () => {
    const fn = stubOpenAI();
    const texts = Array.from({ length: 4 }, (_, i) => `${'word '.repeat(300).trim()} ${i}`); // about 1,500 chars each
    await translateBatch('openai', 'sk-x', texts, 'ar');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('returns null for a text the reply left out and does not resend it one by one', async () => {
    const fn = stubOpenAI({ drop: [1] });
    const out = await translateBatch('openai', 'sk-x', ['Hello there', 'Good morning', 'Thank you'], 'ar');
    expect(out).toEqual(['ترجمة Hello there', null, 'ترجمة Thank you']);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('rejects a reply text that would break the file (line break, %, tag)', async () => {
    stubOpenAI({
      reply: () => JSON.stringify({ translations: [{ id: 0, text: 'سطر\nجديد' }, { id: 1, text: '100% جيد' }, { id: 2, text: '<b>x</b>' }, { id: 3, text: 'سليم' }] }),
    });
    const out = await translateBatch('openai', 'sk-x', ['One', 'Two', 'Three', 'Four'], 'ar');
    expect(out).toEqual([null, null, null, 'سليم']);
  });

  it('gives nulls, not an error, when the reply is not the expected list', async () => {
    stubOpenAI({ reply: () => 'sorry, I cannot do that' });
    expect(await translateBatch('openai', 'sk-x', ['One', 'Two'], 'ar')).toEqual([null, null]);
  });

  it('accepts a plain JSON array reply too', async () => {
    stubOpenAI({ reply: () => JSON.stringify([{ id: 0, text: 'أ' }, { id: 1, text: 'ب' }]) });
    expect(await translateBatch('openai', 'sk-x', ['One', 'Two'], 'ar')).toEqual(['أ', 'ب']);
  });

  it('keeps strings with syntax, and a lone plain string, on the one-by-one path', async () => {
    const fn = stubOpenAI();
    const out = await translateBatch('openai', 'sk-x', ['Hello there', 'Hi %s there', 'Bye {name} now'], 'ar');
    // one plain string: no batch. Two with syntax: one request each.
    expect(fn).toHaveBeenCalledTimes(3);
    expect(out).toEqual(['مفرد Hello there', 'مفرد Hi %s there', 'مفرد Bye {name} now']);
  });

  it('mixes: plain strings batched together, others one by one', async () => {
    const fn = stubOpenAI();
    const out = await translateBatch('openai', 'sk-x', ['Hello there', 'Hi %s there', 'Good morning'], 'ar');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(out).toEqual(['ترجمة Hello there', 'مفرد Hi %s there', 'ترجمة Good morning']);
  });

  it('throws on an HTTP error (bad key) instead of sending one request per string', async () => {
    const fn = stubOpenAI({ status: 401 });
    await expect(translateBatch('openai', 'sk-bad', ['One', 'Two', 'Three'], 'ar')).rejects.toThrow(/OpenAI/);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('keeps the groups that answered when a later group fails, and sends nothing one by one after it', async () => {
    const fn = stubOpenAI({ failOnCall: 2 });
    const texts = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} here`);
    const out = await translateBatch('openai', 'sk-x', texts, 'ar');
    expect(fn).toHaveBeenCalledTimes(2); // group 1 answered, group 2 failed, group 3 never sent, no per-string calls
    expect(out.slice(0, 25)).toEqual(texts.slice(0, 25).map((t) => `ترجمة ${t}`));
    expect(out.slice(25)).toEqual(new Array(35).fill(null));
  });

  it('stops before a group that could outlast the browser wait', async () => {
    vi.useFakeTimers();
    try {
      let now = 0;
      vi.setSystemTime(now);
      const fn = stubOpenAI();
      const inner = fn.getMockImplementation()!;
      fn.mockImplementation(async (u: string, i?: RequestInit) => {
        now += 31000; // each request is slow
        vi.setSystemTime(now);
        return inner(u, i);
      });
      const texts = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} here`);
      const out = await translateBatch('openai', 'sk-x', texts, 'ar');
      expect(fn).toHaveBeenCalledTimes(1); // 31 s used, a 25 s group could end at 56 s > 55 s
      expect(out.slice(0, 25).every((t) => typeof t === 'string')).toBe(true);
      expect(out.slice(25).every((t) => t === null)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a second group start when the first was quick', async () => {
    const fn = stubOpenAI();
    await translateBatch('openai', 'sk-x', Array.from({ length: 30 }, (_, i) => `Sentence number ${i} here`), 'ar');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('puts the source language in the prompt', async () => {
    const fn = stubOpenAI();
    await translateBatch('openai', 'sk-x', ['Bonjour', 'Merci'], 'ar', undefined, 'fr');
    expect(bodies(fn)[0].messages[1].content).toContain('from French');
  });
});
