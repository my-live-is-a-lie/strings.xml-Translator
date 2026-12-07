// @vitest-environment jsdom
// One note when a free engine answers for the provider the user chose, instead of silence.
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

import { runFallbacks, translateSingleSegment } from './translatorEngines';
import type { FallbackStrategy } from './translatorEngines';
import type { FallbackEngine } from './providerFallbackNotice';
import {
  dismissProviderFallback,
  firedFallbackEngines,
  isFallbackEngine,
  getProviderFallbackNotice,
  reportProviderFallback,
  resetProviderFallbackNotice,
} from './providerFallbackNotice';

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

/**
 * Answers the instance, plus whichever free engine the test lets through. Google answers with the
 * gtx shape and MyMemory with its own; an engine the test leaves out fails, so it cannot pass for
 * the other one.
 */
function stubEngines(answers: { google?: string; mymemory?: string; instance?: 'ok' | 503 }) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('lt.example.com')) {
        return answers.instance === 503
          ? json(503, { error: 'Service Unavailable' })
          : json(200, { translatedText: 'bonjour' });
      }
      if (u.includes('mymemory')) {
        return answers.mymemory
          ? json(200, { responseData: { translatedText: answers.mymemory }, matches: [] })
          : json(400, { error: 'not this engine' });
      }
      return answers.google
        ? json(200, [[[answers.google, 'src', null, null, 1]], null, 'en'])
        : json(400, { error: 'not this engine' });
    })
  );
  return calls;
}

const askedTheInstance = (calls: string[]) => calls.some((u) => u.includes('lt.example.com'));

beforeEach(() => {
  vi.stubGlobal('window', {});
  getActiveProvider.mockReset();
  testProviderApiKey.mockReset();
  resetProviderFallbackNotice();
});

afterEach(() => vi.unstubAllGlobals());

describe('a note when a free engine answers for the provider the user chose', () => {
  it('names Google when the instance was skipped for the target language', async () => {
    const calls = stubEngines({ google: 'bonjour' });
    getActiveProvider.mockReturnValue(libreProvider());

    const result = await translateSingleSegment('Skip this language', 'en', 'de');

    expect(askedTheInstance(calls)).toBe(false);
    expect(result?.source).toBe('google');
    // The fallbacks run in parallel, so both engines received the text, not only the winner.
    expect(calls.some((u) => u.includes('googleapis'))).toBe(true);
    expect(calls.some((u) => u.includes('mymemory'))).toBe(true);
    expect(getProviderFallbackNotice()).toMatchObject({
      providerName: 'LibreTranslate',
      engines: ['google', 'mymemory'],
    });
  });

  it('names MyMemory when the instance was skipped for the text limit', async () => {
    const calls = stubEngines({ mymemory: 'bonjour' });
    getActiveProvider.mockReturnValue(libreProvider());

    const result = await translateSingleSegment('limit '.repeat(420), 'en', 'fr');

    expect(askedTheInstance(calls)).toBe(false);
    expect(result?.source).toBe('mymemory');
    expect(getProviderFallbackNotice()).toMatchObject({
      providerName: 'LibreTranslate',
      engines: ['google', 'mymemory'],
    });
  });

  it('names the engine that answered when the instance itself errored', async () => {
    stubEngines({ google: 'bonjour', instance: 503 });
    getActiveProvider.mockReturnValue(libreProvider());

    const result = await translateSingleSegment('Instance is down', 'en', 'fr');

    expect(result?.source).toBe('google');
    expect(getProviderFallbackNotice()).toMatchObject({ engines: ['google', 'mymemory'] });
  });

  it('names only the engine that received the text when the run had just one', () => {
    // Both fallbacks run in parallel, so a real run names two. A run that calls one engine (an ICU
    // segment leaves Google out) must name only that one, never the other.
    reportProviderFallback('LibreTranslate', ['mymemory']);
    expect(getProviderFallbackNotice()).toMatchObject({ engines: ['mymemory'] });

    // A later run that calls only Google replaces the engine list rather than adding to it.
    reportProviderFallback('LibreTranslate', ['google']);
    expect(getProviderFallbackNotice()).toMatchObject({ engines: ['google'] });
  });

  it('says nothing when the private instance answered', async () => {
    stubEngines({ google: 'bonjour' });
    getActiveProvider.mockReturnValue(libreProvider());

    const result = await translateSingleSegment('The instance answers this one', 'en', 'fr');

    expect(result?.source).toBe('libretranslate');
    expect(getProviderFallbackNotice()).toBeNull();
  });

  it('says nothing for a built-in provider, which is the free engine itself', async () => {
    stubEngines({ google: 'bonjour' });
    getActiveProvider.mockReturnValue({
      id: 'google',
      type: 'google',
      name: 'Google Translate',
      isBuiltIn: true,
    });

    const result = await translateSingleSegment('Built in engine', 'en', 'fr');

    expect(result?.source).toBe('google');
    expect(getProviderFallbackNotice()).toBeNull();
  });

  it('keeps one note for the session, and never brings it back after it is dismissed', async () => {
    stubEngines({ google: 'bonjour' });
    getActiveProvider.mockReturnValue(libreProvider());

    await translateSingleSegment('First skipped string', 'en', 'de');
    expect(getProviderFallbackNotice()).toMatchObject({ engines: ['google', 'mymemory'] });

    dismissProviderFallback();
    await translateSingleSegment('Second skipped string', 'en', 'de');
    expect(getProviderFallbackNotice()).toBeNull();
  });

  it('keeps the first note rather than repeating it for every string', async () => {
    stubEngines({ google: 'bonjour' });
    getActiveProvider.mockReturnValue(libreProvider());

    await translateSingleSegment('Third skipped string', 'en', 'de');
    const first = getProviderFallbackNotice();
    await translateSingleSegment('Fourth skipped string', 'en', 'de');

    expect(getProviderFallbackNotice()).toBe(first);
  });
});

describe('the note names only the engines whose request left', () => {
  it('leaves out an engine that was queued but never reached its request', () => {
    // The queue says both engines will run; the run shows only MyMemory got as far as its request.
    expect(firedFallbackEngines(['google', 'mymemory'], new Set(['mymemory']))).toEqual(['mymemory']);

    // Both reached their request: both are named, in the order they were queued.
    expect(firedFallbackEngines(['google', 'mymemory'], new Set(['google', 'mymemory']))).toEqual([
      'google',
      'mymemory',
    ]);

    // Nothing left: nothing to name.
    expect(firedFallbackEngines(['google', 'mymemory'], new Set())).toEqual([]);
  });

  it('names both engines of a real run, and only engines that appear in its requests', async () => {
    // What this pins is the note firing at all, with every engine that took the text: a regression
    // that silenced the note, or named one engine where two ran, fails here. It cannot pin the
    // exclusion, because in every path reachable today both engines fire; the test below does that.
    const calls = stubEngines({ google: 'bonjour', instance: 503 });
    getActiveProvider.mockReturnValue(libreProvider());

    await translateSingleSegment('Instance is down, free engines take it', 'en', 'fr');

    const named = getProviderFallbackNotice()?.engines ?? [];
    expect(named).toEqual(['google', 'mymemory']);
    const requested = (engine: string) => calls.some((u) => u.includes(engine === 'google' ? 'googleapis' : 'mymemory'));
    expect(named.every(requested)).toBe(true);
  });

  it('leaves a queued engine out of the note when it returns before its request', async () => {
    // Both engines are queued, but only Google reaches its request: MyMemory returns first, which
    // is the shape a short-circuit takes. The note is built through the same runner the real
    // translation uses, and it must name Google only.
    const fired = new Set<FallbackEngine>();
    const strategies: FallbackStrategy[] = [
      {
        engine: 'google',
        run: async () => {
          fired.add('google');
          return null;
        },
      },
      { engine: 'mymemory', run: async () => null },
    ];

    await runFallbacks(strategies);

    const queued = strategies.map((strategy) => strategy.engine).filter(isFallbackEngine);
    reportProviderFallback('LibreTranslate', firedFallbackEngines(queued, fired));

    expect(getProviderFallbackNotice()).toMatchObject({ engines: ['google'] });
  });
});
