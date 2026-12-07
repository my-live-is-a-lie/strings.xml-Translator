// LibreTranslate specifics shared by the browser and the Express server: the language-code mapping,
// the shape of what an instance reports about itself, and the message a failed answer deserves.
// Keep this file free of browser-only and Node-only APIs.

/** The public instance, used when the provider card leaves the server URL empty. */
export const DEFAULT_LIBRE_INSTANCE = 'https://libretranslate.com';

/** What an instance told us about itself (GET /languages and GET /frontend/settings). */
export interface LibreInstanceInfo {
  /** Every target code the instance can translate into, from the union of /languages targets. */
  targets: string[];
  /** True when the instance runs with an API key database (keyless requests may be limited or refused). */
  keysEnabled: boolean;
  /** Longest text the instance accepts in one item; -1 when it has no limit. */
  charLimit: number;
  /**
   * Targets already asked about and still missing from `targets`. The instance is asked once per
   * target, not once per string, so a stale card cannot cost a request per translation.
   */
  recheckedTargets?: string[];
}

/** Longest piece of an instance's own error text that is kept. */
const MAX_SERVER_TEXT = 200;

export type LibreErrorKind = 'invalid-key' | 'quota-or-limit' | 'unsupported-language' | 'provider-error';

/**
 * LibreTranslate's own codes for the two Chinese scripts and Brazilian Portuguese.
 * 'pt' is Portugal and 'pb' is Brazil on a LibreTranslate instance, so the app's pt-rBR must not
 * collapse to 'pt'. The public instance lists zh-Hans/zh-Hant but still accepts the legacy 'zh'/'zt'.
 */
export function libreTarget(targetLang: string): string {
  const lower = targetLang.toLowerCase();
  // Traditional Chinese is also what Hong Kong and Macau read; Android spells the script as zh-Hant too.
  if (['zh-rtw', 'zh-tw', 'zh-rhk', 'zh-hk', 'zh-rmo', 'zh-mo', 'zh-hant'].includes(lower)) return 'zt';
  if (lower === 'pt-rbr' || lower === 'pt-br') return 'pb';
  const base = lower.split('-')[0];
  // LibreTranslate has Norwegian Bokmål only, as 'nb'; Android still ships the legacy iw/in codes.
  if (base === 'no' || base === 'nn') return 'nb';
  if (base === 'iw') return 'he';
  if (base === 'in') return 'id';
  return base;
}

/** True when this URL is the public instance (an empty URL means the public instance too). */
export function isPublicLibreInstance(base?: string): boolean {
  const raw = (base || '').trim().toLowerCase();
  if (!raw) return true;
  try {
    const host = new URL(raw.startsWith('http') ? raw : `https://${raw}`).hostname.toLowerCase();
    return host === 'libretranslate.com' || host === 'www.libretranslate.com';
  } catch {
    return false;
  }
}

/**
 * True when a text is longer than the instance's own per-text limit. Such a request can only be
 * refused, so the caller skips it instead of spending a round trip on a guaranteed failure.
 * An unknown or unlimited limit (-1) never blocks anything.
 */
export function libreTextTooLong(info: LibreInstanceInfo | undefined, text: string): boolean {
  if (!info || !(info.charLimit > 0)) return false;
  return text.length > info.charLimit;
}

/** True when the instance's target list covers this app language code. */
export function libreSupportsTarget(info: LibreInstanceInfo | undefined, targetLang: string): boolean {
  if (!info || info.targets.length === 0) return true; // unknown: do not block on a guess
  const wanted = libreTarget(targetLang);
  const aliases: Record<string, string[]> = { zh: ['zh', 'zh-Hans'], zt: ['zt', 'zh-Hant'], pb: ['pb', 'pt-BR'] };
  return (aliases[wanted] || [wanted]).some((code) => info.targets.includes(code));
}

/**
 * True when a stored instance does not list this target and has not been asked about it yet: the
 * one case worth re-reading the instance's language list before skipping it.
 */
export function libreNeedsRecheck(info: LibreInstanceInfo | undefined, targetLang: string): boolean {
  if (!info || info.targets.length === 0) return false; // nothing known: nothing to skip or re-check
  if (libreSupportsTarget(info, targetLang)) return false;
  return !(info.recheckedTargets || []).includes(libreTarget(targetLang));
}

/**
 * The message and kind for a failed LibreTranslate answer. The instance explains its own failures in
 * `error` ("Invalid API key", "ar is not supported", "Slowdown: ..."), so that text is kept instead of
 * being replaced by a bare HTTP status.
 */
export function libreErrorInfo(status: number, serverText?: string): { kind: LibreErrorKind; message: string } {
  const detail = (serverText || '').trim();
  const said = detail ? `: ${detail}` : '';

  if (status === 429 || (status === 403 && /banned|blocked|flood/i.test(detail))) {
    return {
      kind: 'quota-or-limit',
      message: `LibreTranslate: الخادم مشغول أو وصل حد الطلبات، انتظر قليلاً أو استخدم نسخة خاصة / The instance is busy or rate-limited${said}`,
    };
  }
  // An instance answers a bad key with 400, 401 or 403 depending on its version, so go by its words too.
  const keyProblem = /api[ _-]?key/i.test(detail);
  if (status === 401 || status === 403 || (status === 400 && keyProblem)) {
    return {
      kind: 'invalid-key',
      message: `LibreTranslate: هذه النسخة تطلب مفتاحاً صالحاً أو رفضت المفتاح الحالي / The instance needs a valid API key${said}`,
    };
  }
  if (status === 400 && /not supported|unsupported|not available|invalid request/i.test(detail)) {
    return {
      kind: 'unsupported-language',
      message: `LibreTranslate: هذه النسخة لا تدعم هذا الطلب (لغة أو حجم نص) / The instance rejected this request, usually an unsupported language or an oversized text${said}`,
    };
  }
  return {
    kind: 'provider-error',
    message: detail ? `LibreTranslate: ${detail}` : `LibreTranslate: فشل الطلب / Request failed (HTTP ${status})`,
  };
}

/** A failed LibreTranslate answer, carrying the kind the UI shows and the HTTP status. */
export class LibreHttpError extends Error {
  constructor(
    readonly kind: LibreErrorKind,
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'LibreHttpError';
  }
}

/**
 * The two failures the provider card keeps showing (a rejected key, a rate limit), or undefined for
 * any other error. One place decides this, so the server, the device and the translator agree.
 */
export function libreKeyProblemKind(err: unknown): 'invalid-key' | 'quota-or-limit' | undefined {
  if (!(err instanceof LibreHttpError)) return undefined;
  return err.kind === 'invalid-key' || err.kind === 'quota-or-limit' ? err.kind : undefined;
}

/**
 * A keyless probe the instance refused. Deliberately not 'invalid-key': that kind is shown as "API key
 * invalid or disabled", which is wrong when no key was given. Without a kind the UI shows this text.
 */
export function libreKeyRequiredError(status: number): LibreHttpError {
  return new LibreHttpError(
    'provider-error',
    'LibreTranslate: هذا الخادم يتطلب مفتاح API، أضفه في الحقل أعلاه / This instance requires an API key.',
    status
  );
}

/** The error to throw for a non-2xx LibreTranslate answer, keeping the instance's own wording. */
export function libreHttpError(status: number, json: unknown): LibreHttpError {
  const { kind, message } = libreErrorInfo(status, libreServerText(json));
  return new LibreHttpError(kind, message, status);
}

/** The server's own explanation out of a LibreTranslate error body, if it sent one. */
export function libreServerText(json: unknown): string | undefined {
  const error = (json as { error?: unknown } | null)?.error;
  // The text comes from a third-party server and is shown to the user: keep it short.
  return typeof error === 'string' && error.trim() ? error.trim().slice(0, MAX_SERVER_TEXT) : undefined;
}

/**
 * The target a key probe should translate into: one the instance really offers from English, with
 * Arabic preferred. Null when the instance lists no English source, so no probe is attempted.
 */
export function libreProbeTarget(languagesJson: unknown): string | null {
  if (!Array.isArray(languagesJson)) return null;
  const en = languagesJson.find((e) => (e as { code?: unknown } | null)?.code === 'en') as
    | { targets?: unknown }
    | undefined;
  const targets = Array.isArray(en?.targets) ? en.targets.filter((c): c is string => typeof c === 'string' && !!c) : [];
  if (targets.length === 0) return null;
  return targets.includes('ar') ? 'ar' : targets.find((c) => c !== 'en') ?? null;
}

/** Every target code an instance can translate into, from its GET /languages answer. */
export function parseLibreLanguages(json: unknown): string[] {
  if (!Array.isArray(json)) return [];
  const targets = new Set<string>();
  for (const entry of json) {
    const list = (entry as { targets?: unknown } | null)?.targets;
    if (!Array.isArray(list)) continue;
    for (const code of list) {
      if (typeof code === 'string' && code.trim()) targets.add(code.trim());
    }
  }
  return [...targets].sort();
}

/** What GET /frontend/settings says about keys and the per-text character limit. */
export function parseLibreSettings(json: unknown): { keysEnabled: boolean; charLimit: number } {
  const o = (json ?? {}) as { apiKeys?: unknown; charLimit?: unknown };
  const charLimit = typeof o.charLimit === 'number' && Number.isFinite(o.charLimit) ? o.charLimit : -1;
  return { keysEnabled: o.apiKeys === true, charLimit };
}
