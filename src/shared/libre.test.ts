import { describe, expect, it } from 'vitest';
import {
  libreErrorInfo,
  libreHttpError,
  libreServerText,
  libreSupportsTarget,
  libreTarget,
  parseLibreLanguages,
  parseLibreSettings,
} from './libre';

describe('libreTarget', () => {
  it('keeps Brazilian Portuguese apart from Portugal', () => {
    // LibreTranslate: 'pt' is Portugal, 'pb' is Brazil. The app's pt-rBR must not collapse to 'pt'.
    expect(libreTarget('pt-rBR')).toBe('pb');
    expect(libreTarget('pt-BR')).toBe('pb');
    expect(libreTarget('pt')).toBe('pt');
  });

  it('uses zt for Traditional Chinese and zh for Simplified', () => {
    expect(libreTarget('zh-rTW')).toBe('zt');
    expect(libreTarget('zh-rCN')).toBe('zh');
  });

  it('drops the region from every other language', () => {
    expect(libreTarget('en')).toBe('en');
    expect(libreTarget('es-rMX')).toBe('es');
    expect(libreTarget('ar')).toBe('ar');
  });
});

describe('libreSupportsTarget', () => {
  const info = (targets: string[]) => ({ targets, keysEnabled: false, charLimit: -1 });

  it('accepts either code the instance may list for Chinese and Portuguese', () => {
    expect(libreSupportsTarget(info(['en', 'zh-Hans']), 'zh-rCN')).toBe(true);
    expect(libreSupportsTarget(info(['en', 'zh-Hant']), 'zh-rTW')).toBe(true);
    expect(libreSupportsTarget(info(['en', 'pt-BR']), 'pt-rBR')).toBe(true);
    expect(libreSupportsTarget(info(['en', 'pt']), 'pt')).toBe(true);
  });

  it('says no when the instance has no such target', () => {
    expect(libreSupportsTarget(info(['en', 'fr']), 'ar')).toBe(false);
  });

  it('never blocks when nothing is known yet', () => {
    expect(libreSupportsTarget(undefined, 'ar')).toBe(true);
    expect(libreSupportsTarget(info([]), 'ar')).toBe(true);
  });
});

describe('libreErrorInfo', () => {
  it('reads a 429 as busy, keeping the instance wording', () => {
    const { kind, message } = libreErrorInfo(429, 'Slowdown: 30 per minute');
    expect(kind).toBe('quota-or-limit');
    expect(message).toContain('Slowdown: 30 per minute');
  });

  it('reads a ban as busy, not as a bad key', () => {
    expect(libreErrorInfo(403, 'Banned').kind).toBe('quota-or-limit');
  });

  it('reads a rejected key as a key problem and keeps the reason', () => {
    const { kind, message } = libreErrorInfo(403, 'Invalid API key');
    expect(kind).toBe('invalid-key');
    expect(message).toContain('Invalid API key');
  });

  it('reads an unsupported pair as a language problem', () => {
    expect(libreErrorInfo(400, 'ar is not supported').kind).toBe('unsupported-language');
    expect(libreErrorInfo(400, 'en is not supported').message).toContain('en is not supported');
  });

  it('passes any other server text through instead of a bare status', () => {
    const { kind, message } = libreErrorInfo(500, 'Internal translation error');
    expect(kind).toBe('provider-error');
    expect(message).toBe('LibreTranslate: Internal translation error');
  });

  it('falls back to the status when the instance explains nothing', () => {
    expect(libreErrorInfo(502).message).toContain('HTTP 502');
  });
});

describe('libreHttpError', () => {
  it('carries the kind and the status, and lifts the server text out of the body', () => {
    const err = libreHttpError(400, { error: 'ar is not supported' });
    expect(err.kind).toBe('unsupported-language');
    expect(err.status).toBe(400);
    expect(err.message).toContain('ar is not supported');
  });

  it('survives a body that is not a LibreTranslate error', () => {
    expect(libreServerText('<html>nope</html>')).toBeUndefined();
    expect(libreServerText(null)).toBeUndefined();
    expect(libreHttpError(500, null).kind).toBe('provider-error');
  });
});

describe('parseLibreLanguages', () => {
  it('collects every target code an instance can translate into', () => {
    const targets = parseLibreLanguages([
      { code: 'en', name: 'English', targets: ['ar', 'fr', 'en'] },
      { code: 'ar', name: 'Arabic', targets: ['en', 'ar'] },
    ]);
    expect(targets).toEqual(['ar', 'en', 'fr']);
  });

  it('ignores anything that is not a language list', () => {
    expect(parseLibreLanguages(null)).toEqual([]);
    expect(parseLibreLanguages({ error: 'nope' })).toEqual([]);
    expect(parseLibreLanguages([{ code: 'en' }, { targets: [1, 'fr', ''] }])).toEqual(['fr']);
  });
});

describe('parseLibreSettings', () => {
  it('reads the key flag and the character limit', () => {
    expect(parseLibreSettings({ apiKeys: true, charLimit: 5000 })).toEqual({ keysEnabled: true, charLimit: 5000 });
    expect(parseLibreSettings({ apiKeys: false, charLimit: -1 })).toEqual({ keysEnabled: false, charLimit: -1 });
  });

  it('treats a missing or odd settings answer as "no key, no known limit"', () => {
    expect(parseLibreSettings(null)).toEqual({ keysEnabled: false, charLimit: -1 });
    expect(parseLibreSettings({ apiKeys: 'yes', charLimit: 'lots' })).toEqual({ keysEnabled: false, charLimit: -1 });
  });
});
