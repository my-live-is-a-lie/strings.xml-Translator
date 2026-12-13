// Direct client-side calls to third-party translation APIs.
// Uses nativeFetch (CapacitorHttp) on native Android/iOS to bypass browser CORS completely,
// allowing the APK to translate directly without requiring an intermediate backend proxy server.

import { deeplRequestFields, type DeeplOptions } from '../../shared/deeplOptions';
import {
  fetchGoogleGtxRaw,
  normalizeForComparison,
  providerHttpError,
  stripMetadataWrappers,
} from '../../shared/translateCore';
import { abortable, nativeFetch } from './nativeHttp';
import { geminiTranslateDirect } from './geminiDirect';
import { classifyLaraError, ProviderKeyError, type LaraKeyProblem } from '../../shared/providerErrors';
import { normalizeSourceLang, deeplSourceCode, laraSourceCode } from '../../shared/sourceLang';
import { appendStringKey, laraInstructionsWithKey } from './stringKeySettings';
import {
  DEFAULT_LIBRE_INSTANCE,
  libreHttpError,
  libreKeyProblemKind,
  libreKeyRequiredError,
  libreProbeTarget,
  libreTarget,
  parseLibreLanguages,
  parseLibreSettings,
  type LibreInstanceInfo,
} from '../../shared/libre';

export const DIRECT_PROVIDER_TYPES = [
  'lara',
  'deepl',
  'gemini',
  'libretranslate',
] as const;

export type DirectProviderType = (typeof DIRECT_PROVIDER_TYPES)[number];

export interface DirectProviderResult {
  translatedText: string;
  detectedType: string;
}

export interface DirectProviderTestResult {
  success: boolean;
  matched: boolean;
  testSource?: string;
  googleTranslation?: string;
  providerTranslation?: string;
  detectedType?: string;
  error?: string;
  errorKind?: LaraKeyProblem | 'provider-error';
  /** LibreTranslate only: what the instance reported about itself. */
  libreInstance?: LibreInstanceInfo;
}

// The Lara SDK is Node-oriented; load it only when a Lara key is actually used.
async function loadLara() {
  return import('@translated/lara');
}

/** Client-side guard for the user-typed LibreTranslate URL: https only, no credentials, no IP/localhost/private hosts. */
export function assertSafeLibreBase(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('LibreTranslate: رابط غير صالح / Invalid server URL.');
  }
  const h = u.hostname.toLowerCase();
  const isIp = /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[');
  const privateName = h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.');
  if (u.protocol !== 'https:' || u.username || u.password || isIp || privateName) {
    throw new Error('LibreTranslate: يُسمح فقط برابط https لنطاق عام / Only public https domains are allowed.');
  }
  return `${u.origin}${u.pathname.replace(/\/$/, '')}`;
}

const LARA_CONNECTION_TIMEOUT_MS = 12000;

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
      // Fall through to other formats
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
 * Executes a direct translation request to the provider's API.
 * Uses CapacitorHttp on native devices to bypass CORS.
 */
export async function directCallProviderWithKey(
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
): Promise<DirectProviderResult> {
  const src = normalizeSourceLang(sourceLang);
  const baseLang = targetLang.split('-')[0].toLowerCase();
  const trimmedKey = apiKey.trim();
  const trimmedFolderId = folderId?.trim() || '';

  const tryDeepL = async (): Promise<string> => {
    const host = trimmedKey.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
    const deeplTarget =
      targetLang.toLowerCase() === 'pt-rbr'
        ? 'PT-BR'
        : targetLang.toLowerCase() === 'zh-rcn'
        ? 'ZH-HANS'
        : baseLang.toUpperCase();

    const res = await nativeFetch<{ translations?: Array<{ text?: string }> }>(
      `https://${host}/v2/translate`,
      {
        method: 'POST',
        headers: { Authorization: `DeepL-Auth-Key ${trimmedKey}`, 'Content-Type': 'application/json' },
        data: {
          text: [sourceText],
          source_lang: deeplSourceCode(src),
          target_lang: deeplTarget,
          ...deeplRequestFields(deeplOptions),
          // DeepL's context is per request, which is why the key only rides on single-string calls. The user's own
          // context text always comes first and is never replaced.
          ...(stringKey ? { context: appendStringKey(deeplOptions?.context, stringKey) } : {}),
        },
      }
    );
    if (!res.ok) throw providerHttpError('DeepL API', res.status);
    const text = res.data?.translations?.[0]?.text;
    if (!text) throw new Error('DeepL API: استجابة فارغة / Empty translation response');
    return stripMetadataWrappers(text, sourceText);
  };

  const tryLara = async (): Promise<string> => {
    const { AccessKey, AuthToken, Translator: LaraTranslator } = await loadLara();
    // Instructions are per request, so the key rides on single-string calls only, after the user's own instructions.
    const laraExtras = stringKey
      ? { ...laraOptions, instructions: laraInstructionsWithKey(laraOptions?.instructions, stringKey) }
      : laraOptions;
    const laraTarget = laraTargetFor(targetLang);
    const creds = parseLaraCredentials(trimmedKey);

    // 1. Official Lara SDK with AccessKey (ID + Secret)
    if (creds.id && creds.secret) {
      try {
        const lara = new LaraTranslator(new AccessKey(creds.id, creds.secret), {
          connectionTimeoutMs: laraTimeoutMs(laraExtras),
        });
        const result = await lara.translate(sourceText, laraSourceCode(src), laraTarget, laraTranslateOptions(laraExtras));
        if (result && typeof result.translation === 'string' && result.translation.trim()) {
          return stripMetadataWrappers(result.translation, sourceText);
        }
      } catch (err) {
        // A key or quota problem will not change with another language: stop here, spend nothing more.
        const problem = classifyLaraError(err);
        if (problem) throw new ProviderKeyError(problem);
        if (laraTarget !== baseLang) {
          try {
            const lara = new LaraTranslator(new AccessKey(creds.id, creds.secret), {
              connectionTimeoutMs: laraTimeoutMs(laraExtras),
            });
            const fallback = await lara.translate(sourceText, laraSourceCode(src), baseLang, laraTranslateOptions(laraExtras));
            if (fallback && typeof fallback.translation === 'string' && fallback.translation.trim()) {
              return stripMetadataWrappers(fallback.translation, sourceText);
            }
          } catch {
            // Fall through to REST attempts
          }
        }
      }
    }

    // 2. Official Lara SDK with AuthToken
    let tokenProblem: LaraKeyProblem | null = null;
    if (creds.singleToken) {
      try {
        const tokenClient = new LaraTranslator(new AuthToken(creds.singleToken, ''), {
          connectionTimeoutMs: laraTimeoutMs(laraExtras),
        });
        const result = await tokenClient.translate(sourceText, laraSourceCode(src), laraTarget, laraTranslateOptions(laraExtras));
        if (result && typeof result.translation === 'string' && result.translation.trim()) {
          return stripMetadataWrappers(result.translation, sourceText);
        }
      } catch (err) {
        tokenProblem = classifyLaraError(err);
        // Fall through to direct REST probes
      }

      // 3. Direct REST call via nativeFetch
      const headerVariants: Array<Record<string, string>> = [
        { Authorization: `Bearer ${creds.singleToken}` },
        { 'x-api-key': creds.singleToken },
        { Authorization: `Lara:${creds.singleToken}` },
      ];
      interface LaraRestResponse {
        translation?: string;
        data?: { translation?: string };
        content?: { translation?: string };
      }
      for (const authHeader of headerVariants) {
        try {
          const restRes = await nativeFetch<LaraRestResponse>('https://api.laratranslate.com/v2/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeader },
            data: { q: sourceText, source: src, target: laraTarget },
          });
          if (!restRes.ok) continue;

          let tr: string | undefined;
          if (restRes.data && typeof restRes.data === 'object') {
            tr = restRes.data.translation || restRes.data.data?.translation || restRes.data.content?.translation;
          }
          if (!tr && typeof restRes.text === 'string') {
            const lines = restRes.text.split('\n').map((l) => l.trim()).filter(Boolean);
            for (let i = lines.length - 1; i >= 0; i--) {
              try {
                const parsed = JSON.parse(lines[i]);
                tr = parsed.translation || parsed.data?.translation || parsed.content?.translation;
                if (tr) break;
              } catch {
                // not JSON line
              }
            }
          }
          if (tr && typeof tr === 'string') return stripMetadataWrappers(tr, sourceText);
        } catch {
          // try next header
        }
      }
    }

    if (tokenProblem) throw new ProviderKeyError(tokenProblem);
    if (!creds.singleToken && !(creds.id && creds.secret)) {
      throw new Error(
        'Lara Translate: فشل التحقق من المفتاح. أدخل Access Key ID و Secret / Authentication failed: check credentials.'
      );
    }
    throw new Error('Lara Translate: فشل الطلب / Request failed.');
  };

  const tryLibre = async (): Promise<string> => {
    let base = trimmedFolderId ? trimmedFolderId.replace(/\/$/, '') : DEFAULT_LIBRE_INSTANCE;
    if (!base.startsWith('http://') && !base.startsWith('https://')) {
      base = `https://${base}`;
    }
    base = assertSafeLibreBase(base);
    const res = await nativeFetch<{ translatedText?: string }>(`${base}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: {
        q: sourceText,
        source: src,
        target: libreTarget(targetLang),
        format: 'text',
        ...(trimmedKey && trimmedKey !== 'none' ? { api_key: trimmedKey } : {}),
      },
    });
    // The instance explains its own failures ("Invalid API key", "ar is not supported"), so keep them.
    if (!res.ok) throw libreHttpError(res.status, res.data);
    const text = res.data?.translatedText;
    if (!text) throw new Error('LibreTranslate: ردّ غير متوقع / Unexpected response.');
    return stripMetadataWrappers(text, sourceText);
  };

  // Gemini keys are called with their dedicated direct caller (browser/native fetch to Google).
  const tryGemini = async (): Promise<string> =>
    geminiTranslateDirect({
      apiKey: trimmedKey,
      sourceText,
      targetLang,
      targetLocaleName,
      pluralQuantity,
    });

  const runners: Record<DirectProviderType, { type: string; fn: () => Promise<string> }> = {
    lara: { type: 'lara', fn: tryLara },
    deepl: { type: 'deepl', fn: tryDeepL },
    gemini: { type: 'gemini', fn: tryGemini },
    libretranslate: { type: 'libretranslate', fn: tryLibre },
  };

  if ((DIRECT_PROVIDER_TYPES as readonly string[]).includes(providerType)) {
    const runner = runners[providerType as DirectProviderType];
    const translatedText = await runner.fn();
    return { translatedText, detectedType: runner.type };
  }

  // Only Auto-Detect tries the key against every provider. Any other type the app does not know is a
  // saved provider that was removed: refuse it, so its key is never spent on the remaining services.
  if (providerType !== 'auto') throw new Error(`Unknown provider "${providerType}".`);

  // Auto-detect based on key pattern
  let order: DirectProviderType[] = [...DIRECT_PROVIDER_TYPES.filter((t) => t !== 'libretranslate')];
  // AI Studio Gemini keys (AIza... and the newer AQ.. format) are the common Google shape here.
  if (trimmedKey.startsWith('AIza') || trimmedKey.startsWith('AQ.'))
    order = ['gemini', ...order.filter((t) => t !== 'gemini')];
  else if (trimmedKey.endsWith(':fx')) order = ['deepl', ...order.filter((t) => t !== 'deepl')];
  else if ((trimmedKey.includes(':') && !trimmedKey.endsWith(':fx')) || trimmedKey.toLowerCase().includes('lara'))
    order = ['lara', ...order.filter((t) => t !== 'lara')];

  for (const t of order) {
    try {
      const text = await runners[t].fn();
      if (text) return { translatedText: text, detectedType: t };
    } catch {
      // try next
    }
  }

  throw new Error('API key could not be verified with any supported translation provider.');
}

/**
 * Reads what a LibreTranslate instance says about itself, straight from the device: the languages it
 * can translate into and whether it runs with API keys. Both answers are public GETs, so this spends
 * no translation and works on an instance that has no model for the app's test language.
 */
export async function directCheckLibreInstance(
  folderId: string | undefined,
  signal?: AbortSignal,
  apiKey?: string
): Promise<LibreInstanceInfo> {
  let base = folderId?.trim() ? folderId.trim().replace(/\/$/, '') : DEFAULT_LIBRE_INSTANCE;
  if (!base.startsWith('http://') && !base.startsWith('https://')) base = `https://${base}`;
  base = assertSafeLibreBase(base);
  const [languages, settings] = await Promise.all([
    abortable(nativeFetch<unknown>(`${base}/languages`, { timeoutMs: 12000 }), signal),
    abortable(
      nativeFetch<unknown>(`${base}/frontend/settings`, { timeoutMs: 12000 }).catch(() => null),
      signal
    ),
  ]);
  if (!languages.ok) throw libreHttpError(languages.status, languages.data);
  const targets = parseLibreLanguages(languages.data);
  if (targets.length === 0) {
    throw new Error(
      'LibreTranslate: الخادم لم يُرجع قائمة لغات، تأكد أن العنوان خادم LibreTranslate / The instance returned no language list, check that the URL is a LibreTranslate server.'
    );
  }
  const { keysEnabled, charLimit } = parseLibreSettings(settings && settings.ok ? settings.data : null);

  // Neither public endpoint looks at the key, so a typo would pass. When a key was typed, one tiny
  // translation settles it. Only a rejected key fails the check: a busy or failing instance does not.
  const key = (apiKey || '').trim();
  const probeTarget = libreProbeTarget(languages.data);
  if (key && key !== 'none' && probeTarget) {
    const probe = await abortable(
      nativeFetch<unknown>(`${base}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: { q: 'Save', source: 'en', target: probeTarget, format: 'text', api_key: key },
        timeoutMs: 12000,
      }).catch(() => null),
      signal
    );
    if (probe && !probe.ok) {
      const err = libreHttpError(probe.status, probe.data);
      if (err.kind === 'invalid-key') throw err;
    }
  }
  // Keys are on but none was given: both public endpoints ignore the key, so the check would pass
  // and the first real translation would be refused. One keyless probe settles it. Only a refusal
  // (400/401) fails the check; a busy or failing instance does not.
  if ((!key || key === 'none') && keysEnabled && probeTarget) {
    const probe = await abortable(
      nativeFetch<unknown>(`${base}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: { q: 'Save', source: 'en', target: probeTarget, format: 'text' },
        timeoutMs: 12000,
      }).catch(() => null),
      signal
    );
    if (probe && (probe.status === 400 || probe.status === 401)) {
      throw libreKeyRequiredError(probe.status);
    }
  }
  return { targets, keysEnabled, charLimit };
}

/**
 * Tests an API key directly on the client / native device.
 */
export async function directTestProviderApiKey(
  providerType: string,
  apiKey: string,
  folderId?: string,
  signal?: AbortSignal
): Promise<DirectProviderTestResult> {
  const testPhrase = 'Save';
  const targetLang = 'ar';
  const acceptedAnswers = ['حفظ', 'احفظ', 'تخزين', 'حفظ الملف'];

  try {
    // LibreTranslate is verified by what its instance reports, not by a test translation.
    if (providerType === 'libretranslate') {
      const libreInstance = await directCheckLibreInstance(folderId, signal, apiKey);
      return { success: true, matched: true, detectedType: 'libretranslate', libreInstance };
    }

    const res = await abortable(
      directCallProviderWithKey(providerType, apiKey, testPhrase, targetLang, 'Arabic', undefined, folderId),
      signal
    );

    let reference: string | null = null;
    try {
      reference = await fetchGoogleGtxRaw(testPhrase, targetLang, 4000);
    } catch {
      // Reference optional
    }

    const normOut = normalizeForComparison(res.translatedText);
    const normRef = reference ? normalizeForComparison(reference) : null;
    const matchesAccepted = acceptedAnswers.some((a) => normalizeForComparison(a) === normOut);
    const matchesRef = normRef ? normOut === normRef || normOut.includes(normRef) || normRef.includes(normOut) : false;

    return {
      success: true,
      matched: matchesAccepted || matchesRef || normOut.length > 0,
      testSource: testPhrase,
      googleTranslation: reference || acceptedAnswers[0],
      providerTranslation: res.translatedText,
      detectedType: res.detectedType,
    };
  } catch (err) {
    return {
      success: false,
      matched: false,
      error: err instanceof Error ? err.message : 'Unknown authentication error',
      ...(libreKeyProblemKind(err) ? { errorKind: libreKeyProblemKind(err) } : {}),
      ...(err instanceof ProviderKeyError ? { errorKind: err.keyProblem } : {}),
    };
  }
}
