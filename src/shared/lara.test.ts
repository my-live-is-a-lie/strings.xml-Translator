// The Lara vocabulary the browser and the server share, and the one name DeepL goes by in an error on both
// paths. These are the pieces that were copied between the two callers before they moved here.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEEPL_ERROR_NAME,
  LARA_THINK_TIMEOUT_MS,
  laraTargetFor,
  laraTimeoutMs,
  laraTranslateOptions,
  parseLaraCredentials,
} from './lara';
import { directCallProviderWithKey } from '../utils/translation/directProviders';
import { callProviderWithKey } from '../../server/providers';

afterEach(() => vi.unstubAllGlobals());

describe('parseLaraCredentials', () => {
  it('reads a JSON object', () => {
    expect(parseLaraCredentials('{"id":"a","secret":"b"}')).toEqual({ id: 'a', secret: 'b' });
    expect(parseLaraCredentials('{"accessKeyId":"a","accessKeySecret":"b"}')).toEqual({ id: 'a', secret: 'b' });
  });

  it('reads an environment-variable paste', () => {
    expect(parseLaraCredentials('LARA_ACCESS_KEY_ID=a LARA_ACCESS_KEY_SECRET=b')).toEqual({ id: 'a', secret: 'b' });
  });

  it.each([['a:b'], ['a|b'], ['a,b'], ['a b']])('reads the delimited form %s', (raw) => {
    expect(parseLaraCredentials(raw)).toEqual({ id: 'a', secret: 'b' });
  });

  it('keeps a DeepL ":fx" key whole instead of splitting it', () => {
    expect(parseLaraCredentials('abcdef:fx')).toEqual({ singleToken: 'abcdef:fx' });
  });

  it('falls back to a single token', () => {
    expect(parseLaraCredentials('  just-a-token  ')).toEqual({ singleToken: 'just-a-token' });
  });
});

describe('laraTargetFor', () => {
  it('maps the regional codes Lara knows', () => {
    expect(laraTargetFor('zh-rCN')).toBe('zh-CN');
    expect(laraTargetFor('zh-rTW')).toBe('zh-TW');
    expect(laraTargetFor('pt-rBR')).toBe('pt-BR');
  });

  it('otherwise keeps the base language', () => {
    expect(laraTargetFor('ar-EG')).toBe('ar');
    expect(laraTargetFor('EN')).toBe('en');
  });
});

describe('laraTimeoutMs and laraTranslateOptions', () => {
  it('uses the caller’s own connection timeout for a standard call', () => {
    expect(laraTimeoutMs(12000)).toBe(12000);
    expect(laraTimeoutMs(10000)).toBe(10000);
    expect(laraTranslateOptions(12000)).toEqual({ timeoutInMillis: 12000 });
  });

  it('gives a Think answer the longer timeout and its own fields', () => {
    expect(laraTimeoutMs(12000, { reasoning: true })).toBe(LARA_THINK_TIMEOUT_MS);
    expect(laraTranslateOptions(10000, { reasoning: true, reasoningEffort: 'high' })).toEqual({
      timeoutInMillis: LARA_THINK_TIMEOUT_MS,
      reasoning: true,
      reasoningEffort: 'high',
    });
  });

  it('passes the card options through and drops an empty instruction list', () => {
    expect(
      laraTranslateOptions(12000, { instructions: ['keep the tone'], noTrace: true, style: 'fluid' })
    ).toEqual({ timeoutInMillis: 12000, instructions: ['keep the tone'], noTrace: true, style: 'fluid' });
    expect(laraTranslateOptions(12000, { instructions: [] })).toEqual({ timeoutInMillis: 12000 });
  });
});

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
