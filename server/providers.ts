// Server-side calls to third-party translation APIs using the key the user supplied for a single request.
// Keys are never logged or stored here.
import { AccessKey, AuthToken, Translator as LaraTranslator } from '@translated/lara';
import { parseSafeBaseUrl, safeJsonGet, safeJsonPost } from './safeHttp';
import {
  fetchGoogleGtxRaw,
  fetchWithTimeout,
  normalizeForComparison,
  providerHttpError,
  stripMetadataWrappers,
} from '../src/shared/translateCore';
import { classifyLaraError, ProviderKeyError, type LaraKeyProblem } from '../src/shared/providerErrors';
import { logProviderError, toUserMessage } from './errorText';
import { deeplRequestFields, type DeeplOptions } from '../src/shared/deeplOptions';
import { appendStringKey, laraInstructionsWithKey } from '../src/utils/translation/stringKeySettings';
import { normalizeSourceLang, deeplSourceCode, laraSourceCode } from '../src/shared/sourceLang';
import {
  DEFAULT_LIBRE_INSTANCE,
  LibreHttpError,
  libreHttpError,
  libreKeyProblemKind,
  libreKeyRequiredError,
  libreProbeTarget,
  libreTarget,
  parseLibreLanguages,
  parseLibreSettings,
  type LibreInstanceInfo,
} from '../src/shared/libre';

export { DEFAULT_LIBRE_INSTANCE };

export const PROVIDER_TYPES = [
  'lara',
  'deepl',
  'libretranslate',
] as const;
// Providers that can be tried against an unknown key; LibreTranslate needs a server URL so it is never probed.
const AUTO_PROBE_TYPES = PROVIDER_TYPES.filter((t) => t !== 'libretranslate');
export type ProviderType = (typeof PROVIDER_TYPES)[number];

export interface ProviderResult {
  translatedText: string;
  detectedType: string;
}

const LARA_CONNECTION_TIMEOUT_MS = 10000;

/** Extra Lara translate options chosen on the provider card: Think mode (reasoning) and its effort. */
export interface LaraTranslateExtras {
  reasoning?: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  instructions?: string[];
  noTrace?: boolean;
  style?: 'faithful' | 'fluid' | 'creative';
}

/** Think (reasoning) answers are much slower, so it gets a longer timeout; Standard keeps the normal one. */
const LARA_THINK_TIMEOUT_MS = 60000;
function laraTimeoutMs(extras?: LaraTranslateExtras): number {
  return extras?.reasoning ? LARA_THINK_TIMEOUT_MS : LARA_CONNECTION_TIMEOUT_MS;
}

function laraTranslateOptions(extras?: LaraTranslateExtras) {
  return {
    timeoutInMillis: laraTimeoutMs(extras),
    ...(extras?.instructions?.length ? { instructions: extras.instructions } : {}),
    ...(extras?.noTrace ? { noTrace: true } : {}),
    ...(extras?.style ? { style: extras.style } : {}),
    ...(extras?.reasoning
      ? { reasoning: true, ...(extras.reasoningEffort ? { reasoningEffort: extras.reasoningEffort } : {}) }
      : {}),
  };
}

function parseLaraCredentials(raw: string): { id?: string; secret?: string; singleToken?: string } {
  const cleaned = raw.trim();

  // 1. JSON object format: {"id":"...", "secret":"..."}
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, string>;
      const id = parsed.id || parsed.accessKeyId || parsed.access_key_id || parsed.LARA_ACCESS_KEY_ID;
      const secret =
        parsed.secret || parsed.accessKeySecret || parsed.access_key_secret || parsed.LARA_ACCESS_KEY_SECRET;
      if (id && secret) {
        return { id: String(id).trim(), secret: String(secret).trim() };
      }
    } catch {
      // Fall through to the other formats
    }
  }

  // 2. Environment variable paste format: LARA_ACCESS_KEY_ID=... LARA_ACCESS_KEY_SECRET=...
  const envIdMatch = cleaned.match(/LARA_ACCESS_KEY_ID\s*=\s*["']?([^\s"']+)["']?/i);
  const envSecretMatch = cleaned.match(/LARA_ACCESS_KEY_SECRET\s*=\s*["']?([^\s"']+)["']?/i);
  if (envIdMatch?.[1] && envSecretMatch?.[1]) {
    return { id: envIdMatch[1].trim(), secret: envSecretMatch[1].trim() };
  }

  // 3. Delimited format: id:secret, id|secret, id,secret, or "id secret" (DeepL ":fx" keys excluded)
  if (!cleaned.endsWith(':fx')) {
    for (const sep of [':', '|', ',']) {
      const idx = cleaned.indexOf(sep);
      if (idx > 0 && idx < cleaned.length - 1) {
        const id = cleaned.slice(0, idx).trim();
        const secret = cleaned.slice(idx + 1).trim();
        if (id && secret) {
          return { id, secret };
        }
      }
    }
    const parts = cleaned.split(/\s+/);
    if (parts.length === 2 && parts[0] && parts[1]) {
      return { id: parts[0].trim(), secret: parts[1].trim() };
    }
  }

  return { singleToken: cleaned };
}

function laraTargetFor(targetLang: string): string {
  const lower = targetLang.toLowerCase();
  if (lower === 'zh-rcn') return 'zh-CN';
  if (lower === 'zh-rtw') return 'zh-TW';
  if (lower === 'pt-rbr') return 'pt-BR';
  return lower.split('-')[0];
}

/**
 * Translates `sourceText` (English) with the given provider using the caller's key.
 * Throws a user-readable error when the provider cannot be used.
 */
export async function callProviderWithKey(
  providerType: string,
  apiKey: string,
  sourceText: string,
  targetLang: string,
  targetLocaleName?: string,
  pluralQuantity?: string,
  folderId?: string,
  laraOptions?: LaraTranslateExtras,
  sourceLang = 'en',
  deeplOptions?: DeeplOptions,
  /** The string's resource name, sent as untranslated context when the user turned that option on. */
  stringKey?: string
): Promise<ProviderResult> {
  const src = normalizeSourceLang(sourceLang);
  const baseLang = targetLang.split('-')[0].toLowerCase();
  const trimmedKey = apiKey.trim();
  const trimmedFolderId = folderId?.trim() || '';

  const tryDeepL = async (): Promise<string> => {
    const host = trimmedKey.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
    const deeplTarget =
      targetLang.toLowerCase() === 'pt-rbr' ? 'PT-BR' : targetLang.toLowerCase() === 'zh-rcn' ? 'ZH-HANS' : baseLang.toUpperCase();
    const res = await fetchWithTimeout(`https://${host}/v2/translate`, {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${trimmedKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: [sourceText],
        source_lang: deeplSourceCode(src),
        target_lang: deeplTarget,
        ...deeplRequestFields(deeplOptions),
        // DeepL's context is per request: the user's own text first, the key appended, never replaced.
        ...(stringKey ? { context: appendStringKey(deeplOptions?.context, stringKey) } : {}),
      }),
    });
    if (!res.ok) throw providerHttpError('DeepL', res.status);
    const data = (await res.json()) as { translations?: Array<{ text?: string }> };
    const text = data.translations?.[0]?.text;
    if (!text) throw new Error('DeepL: استجابة فارغة / Empty translation response');
    return stripMetadataWrappers(text, sourceText);
  };

  const tryLara = async (): Promise<string> => {
    const laraTarget = laraTargetFor(targetLang);
    const creds = parseLaraCredentials(trimmedKey);
    // Instructions are per request: the user's own instructions first, the key appended, single-string calls only.
    const laraExtras = stringKey
      ? { ...laraOptions, instructions: laraInstructionsWithKey(laraOptions?.instructions, stringKey) }
      : laraOptions;

    // 1. Official Lara SDK with AccessKey (ID + Secret)
    if (creds.id && creds.secret) {
      const lara = new LaraTranslator(new AccessKey(creds.id, creds.secret), {
        connectionTimeoutMs: laraTimeoutMs(laraOptions),
      });
      try {
        const result = await lara.translate(sourceText, laraSourceCode(src), laraTarget, laraTranslateOptions(laraExtras));
        if (result && typeof result.translation === 'string' && result.translation.trim()) {
          return stripMetadataWrappers(result.translation, sourceText);
        }
      } catch (err) {
        // A key or quota problem will not change with another language: stop here, spend nothing more.
        const problem = classifyLaraError(err);
        if (problem) throw new ProviderKeyError(problem);
        if (laraTarget !== baseLang) {
          const fallback = await lara.translate(sourceText, laraSourceCode(src), baseLang, laraTranslateOptions(laraExtras));
          if (fallback && typeof fallback.translation === 'string' && fallback.translation.trim()) {
            return stripMetadataWrappers(fallback.translation, sourceText);
          }
        }
        throw err;
      }
    }

    // 2. Official Lara SDK with AuthToken (single token / JWT)
    let tokenProblem: LaraKeyProblem | null = null;
    if (creds.singleToken) {
      try {
        const tokenClient = new LaraTranslator(new AuthToken(creds.singleToken, ''), {
          connectionTimeoutMs: laraTimeoutMs(laraOptions),
        });
        const result = await tokenClient.translate(sourceText, laraSourceCode(src), laraTarget, laraTranslateOptions(laraExtras));
        if (result && typeof result.translation === 'string' && result.translation.trim()) {
          return stripMetadataWrappers(result.translation, sourceText);
        }
      } catch (err) {
        tokenProblem = classifyLaraError(err);
        // Fall through to the REST header probes
      }

      // 3. Direct REST call with the token in one of the accepted header formats
      const headerVariants: Array<Record<string, string>> = [
        { Authorization: `Bearer ${creds.singleToken}` },
        { 'x-api-key': creds.singleToken },
        { Authorization: `Lara:${creds.singleToken}` },
      ];
      for (const authHeader of headerVariants) {
        try {
          const restRes = await fetchWithTimeout('https://api.laratranslate.com/v2/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeader },
            body: JSON.stringify({ q: sourceText, source: src, target: laraTarget }),
          });
          if (!restRes.ok) continue;
          const lines = (await restRes.text())
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          for (let i = lines.length - 1; i >= 0; i--) {
            try {
              const parsed = JSON.parse(lines[i]) as {
                translation?: string;
                data?: { translation?: string };
                content?: { translation?: string };
              };
              const tr = parsed.translation || parsed.data?.translation || parsed.content?.translation;
              if (tr && typeof tr === 'string') return stripMetadataWrappers(tr, sourceText);
            } catch {
              // Not JSON; try the previous line
            }
          }
        } catch {
          // Try the next header format
        }
      }
    }

    if (tokenProblem) throw new ProviderKeyError(tokenProblem);
    if (!creds.singleToken && !(creds.id && creds.secret)) {
      throw new Error(
        'Lara Translate: فشل التحقق من المفتاح. أدخل Access Key ID و Secret / Authentication failed: provide the Access Key ID and Secret.'
      );
    }
    throw new Error('Lara Translate: فشل الطلب / Request failed.');
  };

  const tryLibre = async (): Promise<string> => {
    // For this provider the "folder ID" field carries the instance URL. The key is optional ('none' = no key).
    const base = parseSafeBaseUrl(trimmedFolderId || DEFAULT_LIBRE_INSTANCE);
    const { status, json } = await safeJsonPost(base, '/translate', {
      q: sourceText,
      source: src,
      target: libreTarget(targetLang),
      format: 'text',
      ...(trimmedKey && trimmedKey !== 'none' ? { api_key: trimmedKey } : {}),
    });
    // The instance explains its own failures ("ar is not supported", "Slowdown"), so keep its words.
    if (status < 200 || status >= 300) throw libreHttpError(status, json);
    const text = (json as { translatedText?: string } | null)?.translatedText;
    if (!text) throw new Error('LibreTranslate: ردّ غير متوقع / Unexpected response.');
    return text;
  };

  const runners: Record<ProviderType, { type: string; fn: () => Promise<string> }> = {
    lara: { type: 'lara', fn: tryLara },
    deepl: { type: 'deepl', fn: tryDeepL },
    libretranslate: { type: 'libretranslate', fn: tryLibre },
  };

  if ((PROVIDER_TYPES as readonly string[]).includes(providerType)) {
    const runner = runners[providerType as ProviderType];
    return { translatedText: await runner.fn(), detectedType: runner.type };
  }

  // Only Auto-Detect tries the key against every provider. Any other type the app does not know is a
  // saved provider that was removed: refuse it, so its key is never spent on the remaining services.
  if (providerType !== 'auto')
    throw new Error('Unknown provider. / مزود غير معروف.');

  // Auto-detect: order the probes by the key's shape, then run them in parallel.
  // The first success in priority order wins, so the total time is bounded by the slowest probe, not the sum.
  let order: ProviderType[] = [...AUTO_PROBE_TYPES];
  if (trimmedKey.endsWith(':fx')) order = ['deepl', ...order.filter((t) => t !== 'deepl')];
  else if ((trimmedKey.includes(':') && !trimmedKey.endsWith(':fx')) || trimmedKey.toLowerCase().includes('lara'))
    order = ['lara', ...order.filter((t) => t !== 'lara')];

  const probes = order.map((t) => runners[t]);
  const settled = await Promise.allSettled(probes.map((p) => p.fn()));
  for (let i = 0; i < settled.length; i++) {
    const outcome = settled[i];
    if (outcome.status === 'fulfilled' && outcome.value) {
      return { translatedText: outcome.value, detectedType: probes[i].type };
    }
  }
  throw new Error('API key could not be verified with any supported translation provider. / تعذّر التحقق من المفتاح مع أي مزود مدعوم.');
}

/**
 * Reference translation from Google (unofficial GTX endpoint) used by the key test.
 * Returns null when Google is unreachable so the caller can fall back to accepted equivalents.
 */
export async function getReferenceTranslation(sourceText: string, targetLang: string): Promise<string | null> {
  try {
    const raw = await fetchGoogleGtxRaw(sourceText, targetLang);
    return stripMetadataWrappers(raw, sourceText) || null;
  } catch {
    return null;
  }
}

/** True when a provider's output matches the reference (or an accepted equivalent) after normalization. */
export function outputMatchesReference(providerOutput: string, reference: string | null, accepted: string[]): boolean {
  const normProvider = normalizeForComparison(providerOutput);
  if (!normProvider) return false;
  const candidates = new Set([...accepted.map(normalizeForComparison)]);
  if (reference) {
    const normRef = normalizeForComparison(reference);
    if (normProvider === normRef || normProvider.includes(normRef) || normRef.includes(normProvider)) return true;
  }
  return candidates.has(normProvider);
}

/**
 * Reads what a LibreTranslate instance says about itself: the languages it can translate into and
 * whether it runs with API keys. Both answers are public GETs, so verifying an instance costs no
 * translation and works on an instance that has no model for the app's test language.
 */
export async function checkLibreInstance(
  base: URL,
  apiKey?: string,
  timeoutMs = 12000
): Promise<LibreInstanceInfo> {
  const [languages, settings] = await Promise.all([
    safeJsonGet(base, '/languages', timeoutMs),
    safeJsonGet(base, '/frontend/settings', timeoutMs).catch(() => null),
  ]);
  if (languages.status < 200 || languages.status >= 300) throw libreHttpError(languages.status, languages.json);
  const targets = parseLibreLanguages(languages.json);
  if (targets.length === 0) {
    throw new LibreHttpError(
      'provider-error',
      'LibreTranslate: الخادم لم يُرجع قائمة لغات، تأكد أن العنوان خادم LibreTranslate / The instance returned no language list, check that the URL is a LibreTranslate server.',
      languages.status
    );
  }
  const settingsJson = settings && settings.status >= 200 && settings.status < 300 ? settings.json : null;
  const { keysEnabled, charLimit } = parseLibreSettings(settingsJson);

  // Neither public endpoint looks at the key, so a typo would pass. When a key was typed, one tiny
  // translation settles it. Only a rejected key fails the check: a busy or failing instance does not.
  const key = (apiKey || '').trim();
  const probeTarget = libreProbeTarget(languages.json);
  if (key && key !== 'none' && probeTarget) {
    const probe = await safeJsonPost(
      base,
      '/translate',
      { q: 'Save', source: 'en', target: probeTarget, format: 'text', api_key: key },
      timeoutMs
    ).catch(() => null);
    if (probe && (probe.status < 200 || probe.status >= 300)) {
      const err = libreHttpError(probe.status, probe.json);
      if (err.kind === 'invalid-key') throw err;
    }
  }
  // Keys are on but none was given: both public endpoints ignore the key, so the check would pass
  // and the first real translation would be refused. One keyless probe settles it. Only a refusal
  // (400/401) fails the check; a busy or failing instance does not.
  if ((!key || key === 'none') && keysEnabled && probeTarget) {
    const probe = await safeJsonPost(
      base,
      '/translate',
      { q: 'Save', source: 'en', target: probeTarget, format: 'text' },
      timeoutMs
    ).catch(() => null);
    if (probe && (probe.status === 400 || probe.status === 401)) {
      throw libreKeyRequiredError(probe.status);
    }
  }
  return { targets, keysEnabled, charLimit };
}

export interface ProviderTestReply {
  status: number;
  body: Record<string, unknown>;
}

/**
 * The LibreTranslate branch of POST /api/providers/test, as a plain value: an instance is verified
 * by what it says about itself, and a failure is worded for the user with a key problem kept as a
 * key problem. The route only forwards this to the response, so the whole branch is testable
 * without starting the server.
 */
export async function libreProviderTestReply(folderId: string, apiKey: string): Promise<ProviderTestReply> {
  try {
    const base = parseSafeBaseUrl(folderId || DEFAULT_LIBRE_INSTANCE);
    const libreInstance = await checkLibreInstance(base, apiKey);
    return { status: 200, body: { success: true, matched: true, detectedType: 'libretranslate', libreInstance } };
  } catch (error) {
    logProviderError('providers/test', error);
    return {
      status: 400,
      body: {
        success: false,
        matched: false,
        ...(libreKeyProblemKind(error) ? { errorKind: libreKeyProblemKind(error) } : {}),
        error: toUserMessage(
          error,
          'تعذّر الوصول إلى خادم LibreTranslate / Could not reach the LibreTranslate instance.'
        ),
      },
    };
  }
}

/**
 * Translates several English texts in as few requests as the provider allows.
 * DeepL accepts arrays; other providers are called once per text.
 * Returns one entry per input (null where that text could not be translated).
 */
export async function translateBatch(
  providerType: string,
  apiKey: string,
  texts: string[],
  targetLang: string,
  folderId?: string,
  sourceLang = 'en',
  deeplOptions?: DeeplOptions
): Promise<Array<string | null>> {
  const src = normalizeSourceLang(sourceLang);
  const trimmedKey = apiKey.trim();
  const baseLang = targetLang.split('-')[0].toLowerCase();
  const deeplTarget =
    targetLang.toLowerCase() === 'pt-rbr' ? 'PT-BR' : targetLang.toLowerCase() === 'zh-rcn' ? 'ZH-HANS' : baseLang.toUpperCase();

  if (providerType === 'deepl') {
    const host = trimmedKey.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
    const res = await fetchWithTimeout(`https://${host}/v2/translate`, {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${trimmedKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: texts, source_lang: deeplSourceCode(src), target_lang: deeplTarget, ...deeplRequestFields(deeplOptions) }),
    }, 30000);
    if (!res.ok) throw providerHttpError('DeepL', res.status);
    const data = (await res.json()) as { translations?: Array<{ text?: string }> };
    return texts.map((_, i) => data.translations?.[i]?.text ?? null);
  }

  if (providerType === 'libretranslate') {
    const base = parseSafeBaseUrl(folderId || DEFAULT_LIBRE_INSTANCE);
    const { status, json } = await safeJsonPost(
      base,
      '/translate',
      {
        q: texts,
        source: src,
        target: libreTarget(targetLang),
        format: 'text',
        ...(trimmedKey && trimmedKey !== 'none' ? { api_key: trimmedKey } : {}),
      },
      30000
    );
    if (status < 200 || status >= 300) throw libreHttpError(status, json);
    const out = (json as { translatedText?: string[] | string } | null)?.translatedText;
    if (!Array.isArray(out)) return texts.map(() => null);
    return texts.map((_, i) => out[i] ?? null);
  }

  const results: Array<string | null> = new Array(texts.length).fill(null);
  // Indexes that still need a one-by-one call.
  const remaining = texts.map((_, i) => i);

  // Providers without a batch endpoint: per-text calls, 4 at a time
  let next = 0;
  const worker = async () => {
    while (next < remaining.length) {
      const idx = remaining[next++];
      try {
        results[idx] = (await callProviderWithKey(providerType, apiKey, texts[idx], targetLang, undefined, undefined, folderId, undefined, src, deeplOptions))
          .translatedText;
      } catch {
        results[idx] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, remaining.length) }, worker));
  return results;
}
