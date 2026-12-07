import { describe, expect, it } from 'vitest';
import {
  isPublicLibreInstance,
  libreErrorInfo,
  libreNeedsRecheck,
  libreHttpError,
  libreKeyProblemKind,
  libreProbeTarget,
  libreServerText,
  libreSupportsTarget,
  libreTarget,
  libreTextTooLong,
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

describe('libreTarget: codes the app uses that LibreTranslate spells differently', () => {
  it('maps Norwegian to nb and the legacy Android codes to he and id', () => {
    expect(libreTarget('no')).toBe('nb');
    expect(libreTarget('nn')).toBe('nb');
    expect(libreTarget('iw')).toBe('he');
    expect(libreTarget('in')).toBe('id');
    expect(libreTarget('he')).toBe('he');
  });
});

describe('libreErrorInfo: a rejected key', () => {
  it('reads "Invalid API key" as a key problem even on a 400', () => {
    const { kind } = libreErrorInfo(400, 'Invalid API key');
    expect(kind).toBe('invalid-key');
  });

  it('still reads an unsupported language on a 400 as that', () => {
    expect(libreErrorInfo(400, 'ar is not supported').kind).toBe('unsupported-language');
  });
});

describe('libreServerText: text from a server we do not control', () => {
  it('keeps it short', () => {
    const text = libreServerText({ error: 'x'.repeat(5000) });
    expect(text).toHaveLength(200);
  });
});

describe('libreProbeTarget', () => {
  const list = (targets: string[]) => [{ code: 'en', name: 'English', targets }];

  it('prefers Arabic when English can be translated into it', () => {
    expect(libreProbeTarget(list(['fr', 'ar', 'en']))).toBe('ar');
  });

  it('falls back to another language the instance really offers, never English itself', () => {
    expect(libreProbeTarget(list(['en', 'fr']))).toBe('fr');
  });

  it('gives up (no probe) when the instance has no English source or no targets', () => {
    expect(libreProbeTarget([{ code: 'ar', targets: ['en'] }])).toBeNull();
    expect(libreProbeTarget(list([]))).toBeNull();
    expect(libreProbeTarget({ not: 'a list' })).toBeNull();
  });
});

describe('isPublicLibreInstance', () => {
  it('treats an empty URL and libretranslate.com as the public instance', () => {
    expect(isPublicLibreInstance('')).toBe(true);
    expect(isPublicLibreInstance(undefined)).toBe(true);
    expect(isPublicLibreInstance('https://libretranslate.com')).toBe(true);
    expect(isPublicLibreInstance('https://www.libretranslate.com/')).toBe(true);
    expect(isPublicLibreInstance('libretranslate.com')).toBe(true);
  });

  it('leaves a self-hosted instance alone', () => {
    expect(isPublicLibreInstance('https://lt.example.com')).toBe(false);
    expect(isPublicLibreInstance('https://libretranslate.com.example.org')).toBe(false);
  });
});

describe('libreTextTooLong', () => {
  const info = (charLimit: number) => ({ charLimit }) as never;

  it('skips a text past the instance limit', () => {
    expect(libreTextTooLong(info(10), 'x'.repeat(11))).toBe(true);
  });

  it('sends a text at or under the limit', () => {
    expect(libreTextTooLong(info(10), 'x'.repeat(10))).toBe(false);
    expect(libreTextTooLong(info(10), 'x')).toBe(false);
  });

  it('never blocks when the limit is unknown or unlimited', () => {
    expect(libreTextTooLong(info(-1), 'x'.repeat(5000))).toBe(false);
    expect(libreTextTooLong(info(0), 'x'.repeat(5000))).toBe(false);
    expect(libreTextTooLong(undefined, 'x'.repeat(5000))).toBe(false);
  });
});

describe('libreNeedsRecheck', () => {
  const info = (targets: string[], recheckedTargets?: string[]) => ({ targets, keysEnabled: false, charLimit: -1, recheckedTargets }) as never;

  it('asks once about a target the stored list does not have', () => {
    expect(libreNeedsRecheck(info(['en', 'fr']), 'de')).toBe(true);
  });

  it('never asks about a target it already has, or one it already asked about', () => {
    expect(libreNeedsRecheck(info(['en', 'de']), 'de')).toBe(false);
    expect(libreNeedsRecheck(info(['en', 'fr'], ['de']), 'de')).toBe(false);
  });

  it('asks nothing when no list is stored at all', () => {
    expect(libreNeedsRecheck(undefined, 'de')).toBe(false);
    expect(libreNeedsRecheck(info([]), 'de')).toBe(false);
  });

  it('compares the instance code, so a legacy app code still matches its marker', () => {
    // The app ships 'no' for Norwegian and the instance lists 'nb'.
    expect(libreNeedsRecheck(info(['en'], ['nb']), 'no')).toBe(false);
  });
});

describe('libreTarget: Traditional Chinese spellings', () => {
  it('sends Hong Kong, Macau and the Hant script to zt, and the Hans script to zh', () => {
    expect(libreTarget('zh-rHK')).toBe('zt');
    expect(libreTarget('zh-rMO')).toBe('zt');
    expect(libreTarget('zh-Hant')).toBe('zt');
    expect(libreTarget('zh-Hans')).toBe('zh');
  });
});

describe('libreKeyProblemKind', () => {
  it('names only the two problems the card keeps showing', () => {
    expect(libreKeyProblemKind(libreHttpError(403, { error: 'Invalid API key' }))).toBe('invalid-key');
    expect(libreKeyProblemKind(libreHttpError(429, { error: 'Slowdown' }))).toBe('quota-or-limit');
    expect(libreKeyProblemKind(libreHttpError(400, { error: 'ar is not supported' }))).toBeUndefined();
    expect(libreKeyProblemKind(new Error('boom'))).toBeUndefined();
    expect(libreKeyProblemKind(null)).toBeUndefined();
  });
});
