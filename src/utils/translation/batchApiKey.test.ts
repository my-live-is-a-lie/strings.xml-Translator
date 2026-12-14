// @vitest-environment jsdom
// The key a batch request carries is the plain key the app holds after reading it out of the encrypted secret
// store. The end-to-end test proves the legacy plain-text key is encrypted at rest; this one pins the batch
// path itself, on its own fixture: a batch-safe sentence goes out in one batch request, and the body carries
// the key in the clear.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addCustomProvider,
  getCustomProviders,
  prewarmProviderBatch,
  removeCustomProvider,
  setActiveSourceLang,
} from './translator';
import { setPrefetchEnabled } from './prefetchSettings';
import { getSecret, setSecret } from '../storage/storage';

const serverCalls: string[] = [];
const serverBodies: string[] = [];

function stubServer() {
  serverCalls.length = 0;
  serverBodies.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init: RequestInit) => {
      serverCalls.push(String(url));
      serverBodies.push(String(init.body));
      const texts: string[] = JSON.parse(String(init.body)).texts ?? [];
      return new Response(JSON.stringify({ translations: texts.map((t) => `ar-${t}`) }), { status: 200 });
    })
  );
}

beforeEach(() => {
  localStorage.clear();
  setActiveSourceLang('en');
  setPrefetchEnabled(true);
  for (const p of getCustomProviders()) removeCustomProvider(p.id);
});
afterEach(() => vi.unstubAllGlobals());

describe('the key a batch request carries', () => {
  it('is the plain key read back from the encrypted store', async () => {
    // The provider's key lives in the secret store, which keeps it encrypted on disk; the value the app reads
    // back (and hands to the provider) is the plain one.
    setSecret('provider_key_for_batch', 'SECRET-KEY-123');
    const key = getSecret('provider_key_for_batch');
    expect(key, 'the secret store hands the key back in the clear').toBe('SECRET-KEY-123');

    addCustomProvider({ name: 'DeepL', type: 'deepl', apiKey: key! });
    stubServer();

    await prewarmProviderBatch(
      ['Welcome back! Your changes are saved and ready to share with the team.', 'Open the settings screen'],
      'ar',
      'Arabic',
      ['welcome_text', 'open_settings']
    );

    const batchAt = serverCalls.findIndex((u) => u.includes('translate-batch'));
    expect(batchAt, 'the two sentences go out as one batch request').toBeGreaterThanOrEqual(0);
    expect(serverBodies[batchAt]).toContain('SECRET-KEY-123');
    expect(serverBodies[batchAt]).toContain('Welcome back');
  });
});
