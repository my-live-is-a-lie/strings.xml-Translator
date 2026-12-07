// LibreTranslate specifics shared by the browser and the Express server: the language-code mapping,
// the shape of what an instance reports about itself, and the message a failed answer deserves.
// Keep this file free of browser-only and Node-only APIs.

/** The public instance, used when the provider card leaves the server URL empty. */
export const DEFAULT_LIBRE_INSTANCE = 'https://libretranslate.com';

/** What an instance told us about itself (GET /languages and GET /frontend/settings). */
export interface LibreInstanceInfo {
  /** Every target code the instance can translate into, from the union of /languages targets. */
  targets: string[];
  /** True when the instance runs with an API key database (it will reject keyless requests). */
  keysEnabled: boolean;
  /** Longest text the instance accepts in one item; -1 when it has no limit. */
  charLimit: number;
}

export type LibreErrorKind = 'invalid-key' | 'quota-or-limit' | 'unsupported-language' | 'provider-error';

/**
 * LibreTranslate's own codes for the two Chinese scripts and Brazilian Portuguese.
 * 'pt' is Portugal and 'pb' is Brazil on a LibreTranslate instance, so the app's pt-rBR must not
 * collapse to 'pt'. The public instance lists zh-Hans/zh-Hant but still accepts the legacy 'zh'/'zt'.
 */
export function libreTarget(targetLang: string): string {
  const lower = targetLang.toLowerCase();
  if (lower === 'zh-rtw' || lower === 'zh-tw') return 'zt';
  if (lower === 'pt-rbr' || lower === 'pt-br') return 'pb';
  return lower.split('-')[0];
}

/** True when the instance's target list covers this app language code. */
export function libreSupportsTarget(info: LibreInstanceInfo | undefined, targetLang: string): boolean {
  if (!info || info.targets.length === 0) return true; // unknown: do not block on a guess
  const wanted = libreTarget(targetLang);
  const aliases: Record<string, string[]> = { zh: ['zh', 'zh-Hans'], zt: ['zt', 'zh-Hant'], pb: ['pb', 'pt-BR'] };
  return (aliases[wanted] || [wanted]).some((code) => info.targets.includes(code));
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
  if (status === 401 || status === 403) {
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

/** The error to throw for a non-2xx LibreTranslate answer, keeping the instance's own wording. */
export function libreHttpError(status: number, json: unknown): LibreHttpError {
  const { kind, message } = libreErrorInfo(status, libreServerText(json));
  return new LibreHttpError(kind, message, status);
}

/** The server's own explanation out of a LibreTranslate error body, if it sent one. */
export function libreServerText(json: unknown): string | undefined {
  const error = (json as { error?: unknown } | null)?.error;
  return typeof error === 'string' && error.trim() ? error.trim() : undefined;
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
