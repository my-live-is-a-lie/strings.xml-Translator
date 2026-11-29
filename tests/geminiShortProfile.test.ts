import { afterEach, describe, expect, it, vi } from 'vitest';
import { geminiTranslateDirect } from '../src/utils/geminiDirect';
import { SHORT_INSTRUCTION, SYSTEM_INSTRUCTION } from '../src/shared/translateCore';

const ok = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
const err = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status });
const profileOf = (init: unknown): 'short' | 'full' => {
  const sys = (JSON.parse(String((init as RequestInit).body)) as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text;
  return sys === SHORT_INSTRUCTION ? 'short' : sys === SYSTEM_INSTRUCTION ? 'full' : (() => { throw new Error('unknown profile'); })();
};
const run = (sourceText: string, extra: object = {}) =>
  geminiTranslateDirect({ apiKey: 'k', sourceText, targetLang: 'ar', candidateModels: ['m2'], model: 'm1', ...extra });

afterEach(() => vi.unstubAllGlobals());

describe('short profile for plain strings', () => {
  it('sends a plain string with the short instructions, in one request', async () => {
    const profiles: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => { profiles.push(profileOf(init)); return ok('حفظ'); }));
    expect(await run('Save')).toBe('حفظ');
    expect(profiles).toEqual(['short']);
    expect(SHORT_INSTRUCTION.length).toBeLessThan(SYSTEM_INSTRUCTION.length / 5);
  });

  it.each([
    ['a format token', 'Hello %1$s', 'مرحبا %1$s'],
    ['an ICU block', '{count, plural, one {# item} other {# items}}', '{count, plural, one {# عنصر} other {# عناصر}}'],
    ['a tag', 'Open <b>now</b>', 'افتح <b>الآن</b>'],
    ['a line break', 'Line one\nLine two', 'سطر\nسطرين'],
    ['a quote', 'Say "hi"', 'قل "مرحبا"'],
    ['a resource reference', '@string/app_name', '@string/app_name'],
  ])('never uses the short profile for %s', async (_n, src, reply) => {
    const profiles: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => { profiles.push(profileOf(init)); return ok(reply); }));
    await run(src);
    expect(profiles).toEqual(['full']);
  });

  it('never uses the short profile for a plural form', async () => {
    const profiles: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => { profiles.push(profileOf(init)); return ok('عنصر'); }));
    await run('Item', { pluralQuantity: 'one' });
    expect(profiles).toEqual(['full']);
  });

  it.each([
    ['an empty reply', ''],
    ['a bracketed note', '[ملاحظة] حفظ'],
    ['a reply with a line break', 'حفظ\nSave'],
    ['a reply with a format token the source never had', 'حفظ %s'],
  ])('asks again with the full profile on the same model after %s', async (_n, bad) => {
    const calls: Array<[string, string]> = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
      const p = profileOf(init);
      calls.push([String(u).match(/models\/([^:]+):/)![1], p]);
      return ok(p === 'short' ? bad : 'حفظ');
    }));
    expect(await run('Save')).toBe('حفظ');
    expect(calls).toEqual([['m1', 'short'], ['m1', 'full']]);
  });

  it('does not repeat on the same model after an HTTP error: it goes to the next model, short first', async () => {
    const calls: Array<[string, string]> = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
      const m = String(u).match(/models\/([^:]+):/)![1];
      calls.push([m, profileOf(init)]);
      return m === 'm1' ? err(503, 'high demand') : ok('حفظ');
    }));
    expect(await run('Save')).toBe('حفظ');
    expect(calls).toEqual([['m1', 'short'], ['m2', 'short']]);
  });

  it('a bad key stops after one request', async () => {
    const f = vi.fn(async () => err(400, 'API key not valid. Please pass a valid API key.'));
    vi.stubGlobal('fetch', f);
    await expect(run('Save')).rejects.toThrow(/invalid or disabled/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('a full-profile reply is returned as before even if the short check would reject it (two requests, no third)', async () => {
    const f = vi.fn(async () => ok('[ملاحظة] حفظ'));
    vi.stubGlobal('fetch', f);
    // The full profile reply is only checked for placeholders (as before), so it is returned: the same
    // outcome the call had before the short profile existed. Cleaning it is the caller's job (translatorEngines).
    expect(await run('Save')).toBe('[ملاحظة] حفظ');
    expect(f).toHaveBeenCalledTimes(2);
  });
});
