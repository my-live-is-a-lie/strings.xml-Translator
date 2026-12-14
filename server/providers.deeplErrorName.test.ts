// The page and the server route reach DeepL through different transports, and a failure has to read the same
// on both: one name, from the shared list of names. This test sits with the server's provider tests because it
// imports both sides; src/shared itself imports nothing but its own neighbours.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEEPL_ERROR_NAME } from '../src/shared/lara';
import { directCallProviderWithKey } from '../src/utils/translation/directProviders';
import { callProviderWithKey } from './providers';

afterEach(() => vi.unstubAllGlobals());

describe('the DeepL error name', () => {
  it('is the same on the page and on the server', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 400 })));
    const messageOf = (call: Promise<unknown>) => call.then(() => 'no error', (e: Error) => e.message);
    const fromPage = await messageOf(directCallProviderWithKey('deepl', 'k:fx', 'Hello', 'ar'));
    const fromServer = await messageOf(callProviderWithKey('deepl', 'k:fx', 'Hello', 'ar'));
    expect(fromPage).toContain(DEEPL_ERROR_NAME);
    expect(fromServer).toContain(DEEPL_ERROR_NAME);
    // The old browser wording was "DeepL API": one name now, on both paths.
    expect(fromPage).not.toContain('DeepL API');
    expect(fromPage.startsWith(DEEPL_ERROR_NAME)).toBe(true);
    expect(fromServer.startsWith(DEEPL_ERROR_NAME)).toBe(true);
  });
});
