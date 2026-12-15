// The no-server note: the provider could not even be asked, and the app says why instead of falling back quietly.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  dismissProviderFallback,
  getProviderFallbackNotice,
  reportProviderFallback,
  reportProviderUnavailable,
  resetProviderFallbackNotice,
} from './providerFallbackNotice';

beforeEach(() => {
  // Each test starts from a fresh session: the module keeps one note and one dismissal for the session.
  resetProviderFallbackNotice();
});

describe('a provider that could not run because the build has no server', () => {
  it('is recorded with its reason and no engine', () => {
    reportProviderUnavailable('DeepL API');
    const notice = getProviderFallbackNotice();
    expect(notice).toEqual({ providerName: 'DeepL API', engines: [], reason: 'no-server' });
  });

  it('takes the place of a free-engine note, so the user reads the real reason', () => {
    reportProviderFallback('DeepL API', ['google', 'mymemory']);
    expect(getProviderFallbackNotice()?.engines).toEqual(['google', 'mymemory']);
    reportProviderUnavailable('DeepL API');
    expect(getProviderFallbackNotice()?.reason).toBe('no-server');
  });

  it('is not overwritten when the free engines answer afterwards', () => {
    // The fallback runs after the provider failed, so its note comes second - and the reason is what matters.
    reportProviderUnavailable('DeepL API');
    reportProviderFallback('DeepL API', ['google']);
    expect(getProviderFallbackNotice()).toEqual({ providerName: 'DeepL API', engines: [], reason: 'no-server' });
  });

  it('is still written for another provider, whose own fallback is the news', () => {
    reportProviderUnavailable('DeepL API');
    reportProviderFallback('Lara Translate', ['mymemory']);
    expect(getProviderFallbackNotice()).toEqual({ providerName: 'Lara Translate', engines: ['mymemory'] });
  });

  it('stays quiet after the user dismissed it', () => {
    dismissProviderFallback();
    reportProviderUnavailable('Lara Translate');
    expect(getProviderFallbackNotice()).toBeNull();
  });
});
