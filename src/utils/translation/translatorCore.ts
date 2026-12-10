// Translation core: source-language state, provider config and storage, retry and segment syntax protection.
import { sanitizeDeeplOptions, type DeeplOptions } from '../../shared/deeplOptions';
import type { LibreInstanceInfo } from '../../shared/libre';
import { debugIgnored } from '../debug';
import { getStoredItem, setStoredItem, removeStoredItem, getSecret, setSecret, deleteSecret, isSecretVaultReady, isStorageInitialized } from '../storage/storage';
import { fetchWithTimeout } from '../../shared/translateCore';
import { directTestProviderApiKey } from './directProviders';
import { type ProviderKeyKind } from '../../shared/providerErrors';
import { normalizeSourceLang } from '../../shared/sourceLang';
import { findClauseBodyOpens } from '../qa/placeholderCheck';

/** Source language of the open project (base ISO code). Set by the app when a project opens or its source language changes. */
export let activeSourceLang = 'en';
export function setActiveSourceLang(code?: string | null): void {
  activeSourceLang = normalizeSourceLang(code);
}
export function getActiveSourceLang(): string {
  return activeSourceLang;
}

/** Every engine a suggestion can come from. 'glossary' and 'heuristic' are offline. */
export type TranslationEngine = 'glossary' | 'heuristic' | ProviderEngineType;

// Base URL of the translation server. Empty means same origin (the web app served by the server).
// In Android APK, CapacitorHttp bypasses CORS so providers can also be called directly without a server.
export const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) || '').replace(/\/$/, '');

export function isNativeApp(): boolean {
  const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

/** True when the translation server can be reached (same origin on the web, or VITE_API_BASE in the app). */
export function serverProvidersAvailable(): boolean {
  return API_BASE !== '' || !isNativeApp();
}

/** Native app: key providers are called straight from the device through CapacitorHttp (no CORS). */
export function directProvidersAvailable(): boolean {
  return isNativeApp();
}

const PROVIDERS_UNAVAILABLE =
  'مزودو المفاتيح يتطلبون خادم الترجمة، وهو غير متاح هنا. / API-key providers need the translation server, which is not reachable here.';

/** Logs a fallback in development only; production users simply get the next engine. */
export function logFallback(engine: string, err: unknown): void {
  if (import.meta.env?.DEV) {
    console.warn(`[translator] ${engine} failed, trying next engine:`, err);
  }
}

/**
 * True when a failed request is worth retrying: a network failure, a timeout, or a
 * transient HTTP status (429 rate limit, 408 timeout, 5xx). Auth errors (401/403) and
 * bad requests (400) are permanent for this call and are never retried.
 */
export function isRetryableError(err: unknown): boolean {
  if (err instanceof TypeError) return true; // network failure ("Failed to fetch")
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
    // A structurally damaged reply is a deterministic answer to this prompt: retrying the
    // same request costs quota and time without a better chance of success.
    if (err.name === 'StructuralError') return false;
    const http = err.message.match(/HTTP (\d{3})/);
    if (http) {
      const status = Number(http[1]);
      return status === 408 || status === 429 || (status >= 500 && status < 600);
    }
  }
  return false;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface RetryOptions {
  /** Total attempts including the first one. Default 3 (one try + two retries). */
  maxAttempts?: number;
  /** Delay before the first retry; doubles after each attempt. Default 500ms. */
  baseDelayMs?: number;
}

/**
 * Runs `fn`, retrying it with exponential backoff when it fails with a retryable error
 * (see `isRetryableError`). Gives up after `maxAttempts` and rethrows the last error.
 */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 500;
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt >= maxAttempts || !isRetryableError(err)) throw err;
      await sleep(baseDelayMs * 2 ** (attempt - 1));
    }
  }
}

// Helper: Decode basic HTML entities that APIs sometimes return
export function decodeHtmlEntities(str: string): string {
  // DOMParser builds an inert document: no scripts run and no resources load from provider output.
  const doc = new DOMParser().parseFromString(str, 'text/html');
  return doc.documentElement.textContent ?? '';
}

// Convert Western digits to Arabic-Indic digits (for matching if an MT engine transliterates numbers)
export function toArabicIndicDigits(numStr: string): string {
  const map = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  return numStr.replace(/\d/g, (d) => map[Number(d)]);
}

interface ProtectedToken {
  rawToken: string; // Exact original syntax token, e.g. %1$d, \"%1$s\", @string/msg_threads
  /** True for an ICU clause body (`{He}` in a `select`): text ICU replaces, not syntax. */
  isClauseText?: boolean;
  surrogateId: string; // e.g. 987100
  surrogateText: string; // What we put into the text sent to API
  position: 'start' | 'end' | 'before_punct' | 'middle';
  trailingPunct?: string;
}

// Protect Android syntax tokens in a single line/segment before sending to API
export function protectSegmentSyntax(segment: string): {
  cleanText: string;
  tokens: ProtectedToken[];
  usesEscapedDoubleQuotes: boolean;
} {
  const usesEscapedDoubleQuotes = segment.includes('\\"');
  const tokens: ProtectedToken[] = [];

  // Match:
  // 1. Escaped-quote wrapped format specifiers: \"%1$s\", \'%s\'
  // 2. Parenthesized format specifiers: (%d), (%1$s)
  // 3. Compound format specifiers like %1$d/%2$d
  // 4. Standard Android printf format specifiers: %1$s, %2$d, %s, %d, %1$.1f, %.2f, %%
  // 5. Android @string/... or @plurals/... resource references
  // 6. ICU placeholders {0}, {count} and inline HTML tags <b>, </b>, etc.
  const syntaxRegex =
    /(\\"%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]\\"|\\'%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]\\'|%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]\/%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]|%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]|@(?:string|plurals|array)\/[a-zA-Z0-9_]+|\{[a-zA-Z0-9_-]+\}|<\/?[a-zA-Z][^>]*>)/gi;

  const trimmedSeg = segment.trim();
  // Offsets of ICU clause bodies, so `{He}` inside a `select` is known to be translatable
  // text while `{count}` is a placeholder. Without this the two are indistinguishable by
  // their text alone.
  const clauseBodyOpens = findClauseBodyOpens(segment);

  let cleaned = segment.replace(syntaxRegex, (match, _g1, offset) => {
    const idx = tokens.length;
    const surrogateId = `98710${idx}`;
    const isQuoted =
      (match.startsWith('\\"') && match.endsWith('\\"')) ||
      (match.startsWith("\\'") && match.endsWith("\\'"));
    const surrogateText = isQuoted ? `"${surrogateId}"` : surrogateId;

    const beforeText = segment.slice(0, offset).trim();
    const afterText = segment.slice(offset + match.length).trim();

    let position: ProtectedToken['position'] = 'middle';
    let trailingPunct: string | undefined;

    if (!beforeText) {
      position = 'start';
    } else if (!afterText) {
      position = 'end';
    } else if (/^[?.!؟،,:;)]+$/.test(afterText)) {
      position = 'before_punct';
      trailingPunct = afterText;
    }

    tokens.push({
      rawToken: match,
      isClauseText: clauseBodyOpens.has(offset),
      surrogateId,
      surrogateText,
      position,
      trailingPunct,
    });

    return surrogateText;
  });

  // Unescape remaining \' and \" for cleaner natural-language API input (we re-apply \" if source used it)
  cleaned = cleaned.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\?/g, '?');

  // Avoid unused variable warning
  void trimmedSeg;

  return { cleanText: cleaned, tokens, usesEscapedDoubleQuotes };
}

/**
 * True when re-inserting `rawToken` would duplicate structure the reply already carries.
 *
 * Shape tokens (`{name:type}`, `offset:`, `=0`, `#`, `%s`, `<b>`, `@string/...`) are pure
 * syntax: ICU never translates them, so if the reply has the same token it is already in
 * place and inserting another copy would break the block. Clause bodies (`{He}` inside a
 * `select`) are the opposite: ICU *replaces* them with the translation, so the absence of
 * the English text is the expected, correct outcome and must not trigger an insertion.
 */
function reinsertedTokenWouldDuplicate(result: string, rawToken: string): boolean {
  const inner = rawToken.startsWith('{') && rawToken.endsWith('}') ? rawToken.slice(1, -1) : '';
  // `{name}` (plain placeholder) and `{name, type}` (ICU argument) are syntax;
  // `{He}` / `{Some words}` are clause text.
  if (inner && /^[A-Za-z0-9_-]+$/.test(inner)) return result.includes(rawToken);
  if (inner.includes(',')) return result.includes(rawToken);
  if (/^\{\s*(?:offset:|=\d)/.test(rawToken)) return result.includes(rawToken);
  if (rawToken === '#' || rawToken.startsWith('%') || rawToken.startsWith('<') || rawToken.startsWith('@')) {
    return result.includes(rawToken);
  }
  // Quoted printf specifiers ("\%1$s\", \'%s\') are syntax too, not clause text: they start
  // with a quote, so the checks above miss them, but dropping one would silently lose the
  // specifier (the old guarantee re-inserted them).
  if (rawToken.includes('%')) return result.includes(rawToken);
  // Anything else is translatable clause text: never re-insert it.
  return true;
}

// Restore protected syntax tokens into the translated segment and guarantee none are missing
export function restoreSegmentSyntax(
  translated: string,
  tokens: ProtectedToken[],
  usesEscapedDoubleQuotes: boolean
): string {
  let result = translated;

  tokens.forEach((tk, idx) => {
    const arabicId = toArabicIndicDigits(tk.surrogateId);
    const isQuotedToken =
      (tk.rawToken.startsWith('\\"') && tk.rawToken.endsWith('\\"')) ||
      (tk.rawToken.startsWith("\\'") && tk.rawToken.endsWith("\\'"));

    if (isQuotedToken) {
      // Replace quoted surrogate variations: "987100", «987100», \"987100\", or bare 987100
      const quotedPattern = new RegExp(
        `(?:\\\\?["'«»“”]\\s*)?(?:${tk.surrogateId}|${arabicId}|\\[\\s*#\\s*${idx}\\s*#\\s*\\])(?:\\s*\\\\?["'«»“”])?`,
        'g'
      );
      result = result.replace(quotedPattern, tk.rawToken);
    } else {
      const barePattern = new RegExp(
        `(?:${tk.surrogateId}|${arabicId}|\\[\\s*#\\s*${idx}\\s*#\\s*\\])`,
        'g'
      );
      result = result.replace(barePattern, tk.rawToken);
    }

    // Guarantee: If the translation engine stripped the surrogate token, insert rawToken in its structural position
    // A token whose *meaning* survived must not be re-inserted: an ICU clause such as `{He}`
    // is translatable text, so when the reply already carries that text inside a clause
    // (`male {أعجبه}`) there is nothing to restore. Comparing only the raw string would append
    // the English `{He}` a second time, which ICU then reads as a stray placeholder.
    // Clause text is what ICU replaces, so a translation that no longer contains the
    // English words inside the clause is the expected result, never a lost token.
    if (!tk.isClauseText && !result.includes(tk.rawToken) && !reinsertedTokenWouldDuplicate(result, tk.rawToken)) {
      const trimmedRes = result.trim();
      if (tk.position === 'start') {
        result = `${tk.rawToken} ${trimmedRes}`;
      } else if (tk.position === 'end') {
        result = `${trimmedRes} ${tk.rawToken}`;
      } else if (tk.position === 'before_punct') {
        const punctMatch = trimmedRes.match(/([?.!؟،,:;)]+)$/);
        if (punctMatch) {
          const base = trimmedRes.slice(0, trimmedRes.length - punctMatch[1].length).trimEnd();
          result = `${base} ${tk.rawToken}${punctMatch[1]}`;
        } else {
          result = `${trimmedRes} ${tk.rawToken}`;
        }
      } else {
        result = `${trimmedRes} ${tk.rawToken}`;
      }
    }
  });

  // If the original segment escaped double quotes (\"), ensure any unescaped double quotes in the translation are also escaped as \"
  if (usesEscapedDoubleQuotes) {
    result = result.replace(/(?<!\\)"/g, '\\"');
  }

  return result;
}

export type ProviderEngineType =
  | 'google'
  | 'gemini'
  | 'mymemory'
  | 'lara'
  | 'deepl'
  | 'libretranslate';

export interface TranslationProviderConfig {
  id: string;
  name: string;
  type: ProviderEngineType;
  apiKey?: string;
  /** LibreTranslate only: the instance URL. */
  folderId?: string;
  /** LibreTranslate only: what the instance reported about itself the last time it was checked. */
  libreInstance?: LibreInstanceInfo;
  isBuiltIn?: boolean;
  verifiedAt?: number;
  /** Pinned model for providers that offer a choice (e.g. Gemini). Empty means auto. */
  model?: string;
  /** Thinking/reasoning strength for providers that support it (e.g. Gemini). Empty means the model default. */
  thinkingLevel?: string;
  /** Lara only: 'think' turns on Lara's reasoning mode; empty means Standard. */
  laraMode?: string;
  /** Lara only: reasoning effort (low, medium or high) used with Think. Empty means Lara's default. */
  laraEffort?: string;
  /** Lara only: translation instructions, one per line (each under 20 words). */
  laraInstructions?: string;
  /** Lara only: ask Lara not to store the translated text. */
  laraNoTrace?: boolean;
  /** Lara only: translation style (faithful, fluid or creative). Empty means Lara's default. */
  laraStyle?: string;
  /** DeepL only: formality, model type, context, formatting and sentence splitting. Unset means DeepL's default. */
  deeplOptions?: DeeplOptions;
}

/** Words in one Lara instruction line must stay under this (Lara docs: fewer than 20 words). */
export const LARA_INSTRUCTION_MAX_WORDS = 19;

export function parseLaraInstructions(raw?: string): string[] {
  return (raw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10);
}

/** Builds the Lara options (reasoning, instructions, noTrace, style) from a saved provider. */
/** The one instruction line that carries a string's resource name to Lara (context only). */
export const laraStringKeyInstruction = (key: string) => `String key (context only, do not translate it): ${key}`;

export function laraExtrasFor(p: TranslationProviderConfig, stringKey?: string) {
  if (p.type !== 'lara') return undefined;
  const instructions = parseLaraInstructions(p.laraInstructions).filter(
    (l) => l.split(/\s+/).length <= LARA_INSTRUCTION_MAX_WORDS
  );
  if (stringKey) instructions.push(laraStringKeyInstruction(stringKey));
  const style = ['faithful', 'fluid', 'creative'].includes(p.laraStyle || '')
    ? (p.laraStyle as 'faithful' | 'fluid' | 'creative')
    : undefined;
  const extras = {
    ...(p.laraMode === 'think'
      ? { reasoning: true, reasoningEffort: (p.laraEffort || 'low') as 'low' | 'medium' | 'high' }
      : {}),
    ...(instructions.length ? { instructions } : {}),
    ...(p.laraNoTrace ? { noTrace: true } : {}),
    ...(style ? { style } : {}),
  };
  return Object.keys(extras).length ? extras : undefined;
}

const CUSTOM_PROVIDERS_STORAGE_KEY = 'custom_translation_providers_v1';
const ACTIVE_PROVIDER_STORAGE_KEY = 'active_translation_provider_id_v1';
const AUTO_TRANSLATE_STORAGE_KEY = 'auto_translate_untranslated_v1';

export function getAutoTranslateEnabled(): boolean {
  try {
    return getStoredItem(AUTO_TRANSLATE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAutoTranslateEnabled(enabled: boolean): void {
  try {
    setStoredItem(AUTO_TRANSLATE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch (e) {
    console.error('Failed to save auto-translate setting:', e);
  }
}

export const BUILTIN_TRANSLATION_PROVIDERS: TranslationProviderConfig[] = [
  {
    id: 'google',
    name: 'Google Translate',
    type: 'google',
    isBuiltIn: true,
  },
  {
    id: 'mymemory',
    name: 'MyMemory TM',
    type: 'mymemory',
    isBuiltIn: true,
  },
];

// Parsed provider list, reused while the stored JSON is unchanged (lookups happen for every segment).
let providersParseCache: { raw: string; list: TranslationProviderConfig[] } | null = null;

export function getCustomProviders(): TranslationProviderConfig[] {
  try {
    const raw = getStoredItem(CUSTOM_PROVIDERS_STORAGE_KEY);
    if (!raw) return [];
    if (!providersParseCache || providersParseCache.raw !== raw) {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed.filter(
            (p): p is TranslationProviderConfig =>
              p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.type === 'string'
          )
        : [];
      providersParseCache = { raw, list };
    }
    // Keys come from the vault, which can change without the JSON changing, so they are applied on each call
    return providersParseCache.list.map((p) => ({ ...p, apiKey: getSecret(p.id) ?? p.apiKey }));
  } catch (err) {
    logFallback('providers', err);
    return [];
  }
}

/**
 * Saves providers. When the encrypted vault is ready the API keys go to the vault and are removed from
 * the plain JSON. Otherwise (no secure context) the keys stay in the JSON as before.
 */
export function saveCustomProviders(providers: TranslationProviderConfig[]): void {
  try {
    const vault = isSecretVaultReady();
    const toStore = providers.map((p) => {
      if (!vault) return p;
      if (p.apiKey) setSecret(p.id, p.apiKey);
      else deleteSecret(p.id);
      return { ...p, apiKey: undefined };
    });
    setStoredItem(CUSTOM_PROVIDERS_STORAGE_KEY, JSON.stringify(toStore));
  } catch (e) {
    console.error('Failed to save custom providers:', e);
  }
}

/** Moves API keys saved in plain text by older versions into the encrypted vault. Call after initStorage. */
export function migrateCustomProviderKeys(): void {
  if (!isSecretVaultReady()) return;
  try {
    const raw = getStoredItem(CUSTOM_PROVIDERS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Array<{ apiKey?: unknown }>;
    if (Array.isArray(parsed) && parsed.some((p) => typeof p?.apiKey === 'string' && p.apiKey)) {
      saveCustomProviders(getCustomProviders());
    }
  } catch (e) {
    console.error('Failed to migrate provider keys:', e);
  }
}

/**
 * Google shuts down gemini-2.5-pro and gemini-2.5-flash on Dec 1, 2026 and silently routes calls to
 * these models (billed at their rates). Saved pins are moved to the same models up front, so the
 * pin shows what actually runs. gemini-2.5-flash-lite is not retired and is left alone.
 * Sources: ai.google.dev/gemini-api/docs/deprecations and /thinking.
 * The level lists are a snapshot of those docs (checked Nov 30, 2026): 3.8 Flash takes low/medium/high,
 * 3.5 Flash-Lite takes minimal/low/medium/high, and xhigh is only listed for the Gemini 4 models, so it is
 * cleared on both. The table is used once, for this move; which levels a model accepts is otherwise
 * found at runtime by probeGeminiModel.
 */
const RETIRED_GEMINI_MODELS: Record<string, { model: string; levels: string[] }> = {
  'gemini-2.5-pro': { model: 'gemini-3.8-flash', levels: ['low', 'medium', 'high'] },
  'gemini-2.5-flash': { model: 'gemini-3.5-flash-lite', levels: ['minimal', 'low', 'medium', 'high'] },
};

/** Pure: returns the provider moved off a retired Gemini model, or the same object when nothing applies. */
export function moveOffRetiredGeminiModel(p: TranslationProviderConfig): TranslationProviderConfig {
  if (p.type !== 'gemini' || typeof p.model !== 'string') return p;
  const name = p.model.trim().replace(/^models\//i, '').toLowerCase();
  const target = RETIRED_GEMINI_MODELS[name];
  if (!target) return p;
  // The new model can reject a saved strength (3.8 has no 'minimal'); back to the model default then.
  const level = p.thinkingLevel && !target.levels.includes(p.thinkingLevel) ? undefined : p.thinkingLevel;
  return { ...p, model: target.model, thinkingLevel: level };
}

/**
 * Moves saved Gemini pins off retired models. Safe to repeat. Does nothing until storage has finished
 * loading: before that the provider list may be a stale localStorage copy, and saving it would win over the
 * newer one in IndexedDB. The next launch tries again.
 */
export function migrateRetiredGeminiModels(): void {
  if (!isStorageInitialized()) return;
  try {
    const list = getCustomProviders();
    const next = list.map(moveOffRetiredGeminiModel);
    if (next.some((p, i) => p !== list[i])) saveCustomProviders(next);
  } catch (e) {
    console.error('Failed to migrate retired Gemini models:', e);
  }
}

/**
 * Engines that are no longer part of the app. A setup saved while they existed is cleaned up once on
 * launch: nothing can call them any more, so their card would only fail.
 */
const REMOVED_PROVIDER_TYPES: readonly string[] = ['yandex', 'google_cloud', 'microsoft', 'openai'];

/**
 * Provider ids whose key could not be deleted when their card was dropped, because the vault was not
 * ready yet. They wait in storage so a later launch finishes the job. Capped: a vault that never
 * becomes ready must not grow this list without bound.
 */
const PENDING_SECRET_DELETES_KEY = 'pending_provider_secret_deletes_v1';
const PENDING_SECRET_DELETES_MAX = 50;

/** Pure: the saved providers that are still part of the app. */
export function dropRemovedProviders(list: TranslationProviderConfig[]): TranslationProviderConfig[] {
  return list.filter((p) => !REMOVED_PROVIDER_TYPES.includes(p.type));
}

/** Pure: the ids still waiting for a delete, newest last, without duplicates, capped. */
export function pendingSecretDeletes(existing: string[], dropped: string[]): string[] {
  return [...new Set([...existing, ...dropped])].slice(-PENDING_SECRET_DELETES_MAX);
}

/** The ids recorded by an earlier launch that could not delete their key yet. */
export function readPendingSecretDeletes(): string[] {
  try {
    const raw = getStoredItem(PENDING_SECRET_DELETES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function setPendingSecretDeletes(ids: string[]): void {
  if (ids.length) setStoredItem(PENDING_SECRET_DELETES_KEY, JSON.stringify(ids));
  else removeStoredItem(PENDING_SECRET_DELETES_KEY);
}

/**
 * Deletes the keys of providers removed while the vault was not ready, now that it is. Safe to
 * repeat: the ids are cleared only once the vault can take the deletes, and deleting a key twice
 * costs nothing.
 */
export function flushPendingSecretDeletes(): void {
  if (!isSecretVaultReady()) return;
  const ids = readPendingSecretDeletes();
  if (!ids.length) return;
  ids.forEach((id) => deleteSecret(id));
  // Clearing the ids even when the stored delete itself fails is deliberate. deleteSecret fires the
  // IndexedDB delete without awaiting it and swallows the error, this only runs once the vault is
  // ready, and widening deleteSecret to return a promise is out of scope here. A key left behind
  // costs storage, not safety: no card points at it, so nothing ever reads it.
  setPendingSecretDeletes([]);
}

/**
 * Drops saved providers whose engine is gone, and clears the active provider when it pointed at one.
 * Safe to repeat. Waits for storage like migrateRetiredGeminiModels: before that the provider list may
 * be a stale localStorage copy, and saving it would win over the newer one in IndexedDB.
 */
export function migrateRemovedProviders(): void {
  if (!isStorageInitialized()) return;
  try {
    const list = getCustomProviders();
    const next = dropRemovedProviders(list);
    const dropped = list.filter((p) => !next.includes(p)).map((p) => p.id);
    if (dropped.length) {
      // The key of a dropped provider is never read again, so it goes with its card. When the vault
      // cannot delete it yet, the ids are recorded and the next launch that can finishes the job.
      if (isSecretVaultReady()) dropped.forEach((id) => deleteSecret(id));
      else setPendingSecretDeletes(pendingSecretDeletes(readPendingSecretDeletes(), dropped));
      saveCustomProviders(next);
      const activeId = getStoredItem(ACTIVE_PROVIDER_STORAGE_KEY);
      const known = new Set([...BUILTIN_TRANSLATION_PROVIDERS.map((p) => p.id), ...next.map((p) => p.id)]);
      if (activeId && !known.has(activeId)) removeStoredItem(ACTIVE_PROVIDER_STORAGE_KEY);
    }
    // Keys left behind by a removal that ran before the vault was ready.
    flushPendingSecretDeletes();
  } catch (e) {
    console.error('Failed to drop removed providers:', e);
  }
}

// Legacy: Gemini used to be a built-in provider whose key lived in its own storage slot.
// It is now a regular custom provider (type 'gemini') added from "Add API key".
// Any key saved the old way is migrated once into a custom provider.
const LEGACY_GEMINI_KEY_STORAGE = 'user_gemini_api_key_v1';

function migrateLegacyGeminiKey(): void {
  try {
    const legacyKey = (getStoredItem(LEGACY_GEMINI_KEY_STORAGE) || '').trim();
    if (!legacyKey) return;

    const current = getCustomProviders();
    let migrated = current.find(
      (p) => p.type === 'gemini' && (p.apiKey || '').trim() === legacyKey
    );
    if (!migrated) {
      migrated = {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: 'Gemini API',
        type: 'gemini',
        apiKey: legacyKey,
        isBuiltIn: false,
        verifiedAt: Date.now(),
      };
      saveCustomProviders([...current, migrated]);
    }

    // If Gemini was the selected provider, keep it selected under its new id
    if (getStoredItem(ACTIVE_PROVIDER_STORAGE_KEY) === 'gemini') {
      setStoredItem(ACTIVE_PROVIDER_STORAGE_KEY, migrated.id);
    }
    removeStoredItem(LEGACY_GEMINI_KEY_STORAGE);
  } catch (e) {
    console.error('Failed to migrate legacy Gemini API key:', e);
  }
}

export function getAllTranslationProviders(): TranslationProviderConfig[] {
  migrateLegacyGeminiKey();
  return [...BUILTIN_TRANSLATION_PROVIDERS, ...getCustomProviders()];
}

// Set while a bulk translation runs with a provider picked just for that run (the saved choice is untouched)
let providerOverrideId: string | null = null;

/** Runs `fn` with `providerId` used for every translation, then restores the previous provider. */
export async function withTranslationProvider<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
  const previous = providerOverrideId;
  providerOverrideId = providerId;
  try {
    return await fn();
  } finally {
    providerOverrideId = previous;
  }
}

export function getActiveProviderId(): string {
  if (providerOverrideId && getAllTranslationProviders().some((p) => p.id === providerOverrideId)) {
    return providerOverrideId;
  }
  try {
    const saved = getStoredItem(ACTIVE_PROVIDER_STORAGE_KEY);
    const all = getAllTranslationProviders();
    if (saved && all.some((p) => p.id === saved)) {
      return saved;
    }
  } catch (err) {
    debugIgnored('translator', err);
  }
  // Google Translate works out-of-the-box
  return 'google';
}

export function setActiveProviderId(id: string): void {
  try {
    setStoredItem(ACTIVE_PROVIDER_STORAGE_KEY, id);
  } catch (e) {
    console.error('Failed to save active provider ID:', e);
  }
}

export function getActiveProvider(): TranslationProviderConfig {
  const id = getActiveProviderId();
  const all = getAllTranslationProviders();
  return all.find((p) => p.id === id) || BUILTIN_TRANSLATION_PROVIDERS[0];
}

export function addCustomProvider(input: {
  name: string;
  type: ProviderEngineType;
  apiKey: string;
  folderId?: string;
  model?: string;
  thinkingLevel?: string;
  libreInstance?: LibreInstanceInfo;
}): TranslationProviderConfig {
  const current = getCustomProviders();
  const newProvider: TranslationProviderConfig = {
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: input.name.trim(),
    type: input.type,
    apiKey: input.apiKey.trim(),
    folderId: input.folderId?.trim() || undefined,
    model: input.model?.trim() || undefined,
    thinkingLevel: input.thinkingLevel || undefined,
    libreInstance: input.libreInstance,
    isBuiltIn: false,
    verifiedAt: Date.now(),
  };
  const updated = [...current, newProvider];
  saveCustomProviders(updated);
  setActiveProviderId(newProvider.id);
  return newProvider;
}

export function updateCustomProvider(
  id: string,
  updates: {
    name?: string;
    type?: ProviderEngineType;
    apiKey?: string;
    folderId?: string;
    model?: string;
    thinkingLevel?: string;
    laraMode?: string;
    laraEffort?: string;
    laraInstructions?: string;
    laraNoTrace?: boolean;
    laraStyle?: string;
    deeplOptions?: DeeplOptions;
    libreInstance?: LibreInstanceInfo;
  }
): TranslationProviderConfig | null {
  const current = getCustomProviders();
  const idx = current.findIndex((p) => p.id === id);
  if (idx === -1) return null;

  const existing = current[idx];
  const updatedProvider: TranslationProviderConfig = {
    ...existing,
    name: updates.name !== undefined ? updates.name.trim() || existing.name : existing.name,
    type: updates.type !== undefined ? updates.type : existing.type,
    apiKey: updates.apiKey !== undefined ? updates.apiKey.trim() : existing.apiKey,
    folderId:
      updates.folderId !== undefined ? updates.folderId.trim() || undefined : existing.folderId,
    model: updates.model !== undefined ? updates.model || undefined : existing.model,
    thinkingLevel:
      updates.thinkingLevel !== undefined ? updates.thinkingLevel || undefined : existing.thinkingLevel,
    laraMode: updates.laraMode !== undefined ? updates.laraMode || undefined : existing.laraMode,
    laraEffort: updates.laraEffort !== undefined ? updates.laraEffort || undefined : existing.laraEffort,
    laraInstructions:
      updates.laraInstructions !== undefined ? updates.laraInstructions.trim() || undefined : existing.laraInstructions,
    laraNoTrace: updates.laraNoTrace !== undefined ? updates.laraNoTrace || undefined : existing.laraNoTrace,
    laraStyle: updates.laraStyle !== undefined ? updates.laraStyle || undefined : existing.laraStyle,
    deeplOptions:
      updates.deeplOptions !== undefined ? sanitizeDeeplOptions(updates.deeplOptions) : existing.deeplOptions,
    libreInstance: updates.libreInstance !== undefined ? updates.libreInstance : existing.libreInstance,
    verifiedAt: Date.now(),
  };

  const updatedList = [...current];
  updatedList[idx] = updatedProvider;
  saveCustomProviders(updatedList);
  return updatedProvider;
}

export function removeCustomProvider(id: string): void {
  const current = getCustomProviders();
  const updated = current.filter((p) => p.id !== id);
  saveCustomProviders(updated);
  deleteSecret(id);
  if (getActiveProviderId() === id) {
    setActiveProviderId('google');
  }
}

export interface ProviderTestResult {
  success: boolean;
  matched: boolean;
  testSource?: string;
  googleTranslation?: string;
  providerTranslation?: string;
  detectedType?: ProviderEngineType;
  /** Categorized failure for UI copy; the UI renders Arabic from this instead of the raw message. */
  errorKind?: ProviderKeyKind | 'unreachable' | 'provider-error' | 'unknown';
  /** LibreTranslate only: what the instance reported about itself, stored with the provider. */
  libreInstance?: LibreInstanceInfo;
  /** The model that answered the verification call, so it can become the provider's default. */
  workingModel?: string;
  /** Key authenticated but every model answered a model-scoped quota; accepted with a flag. */
  modelsQuotaLimited?: boolean;
  /** Key authenticated but every candidate model is gone or retired; accepted with a flag. */
  noWorkingModel?: boolean;
  /** Key authenticated and models answered, but no clean translation came back to compare. */
  translationUnverified?: boolean;
  error?: string;
}

export async function testProviderApiKey(
  providerType: string,
  apiKey: string,
  folderId?: string,
  signal?: AbortSignal
): Promise<ProviderTestResult> {
  const trimmedKey = apiKey.trim();
  const trimmedFolder = folderId?.trim() || undefined;

  // 1. Server first (same origin on the web, or VITE_API_BASE in the app)
  if (serverProvidersAvailable()) {
    try {
      const res = await fetchWithTimeout(
        `${API_BASE}/api/providers/test`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ providerType, apiKey: trimmedKey, folderId: trimmedFolder }),
        },
        30000,
        signal
      );
      if (res.ok) {
        return (await res.json()) as ProviderTestResult;
      }
      // The server's own answer about this key (its reason, or a categorized key problem) is the
      // result: do not replace it with "server unreachable" or retry it another way.
      const failure = (await res.json().catch(() => null)) as ProviderTestResult | null;
      if (failure && failure.success === false && (failure.errorKind || typeof failure.error === 'string')) {
        return failure;
      }
    } catch (serverErr) {
      // A cancelled test stops here: no fallback request, no result.
      if (signal?.aborted) return { success: false, matched: false, error: 'Cancelled' };
      logFallback('server provider test', serverErr);
    }
  }

  // 2. Direct client test, native app only (CapacitorHttp bypasses CORS)
  if (!directProvidersAvailable()) {
    return { success: false, matched: false, error: PROVIDERS_UNAVAILABLE };
  }
  try {
    const directRes = await directTestProviderApiKey(providerType, trimmedKey, trimmedFolder, signal);
    return directRes as ProviderTestResult;
  } catch (err) {
    if (signal?.aborted) return { success: false, matched: false, error: 'Cancelled' };
    return {
      success: false,
      matched: false,
      error: err instanceof Error ? err.message : 'Network error while testing API key',
    };
  }
}

/**
 * Strip any metadata wrappers or labels such as "[ترجمة المصطلح: ...]" or "[Translation: ...]"
 * while preserving legitimate brackets that were part of the original source text.
 */
export function stripMetadataLabels(text: string, sourceText: string): string {
  let cleaned = text.trim();

  // Remove prefixes/wrappers like "[ترجمة المصطلح: ...]", "ترجمة المصطلح: ...", "[Translation: ...]"
  const labelPattern = /^\[?\s*(?:ترجمة المصطلح|ترجمة النص|ترجمة|Translation|Translated text)\s*[:：-]\s*(.*?)\s*\]?$/i;
  const labelMatch = cleaned.match(labelPattern);
  if (labelMatch && labelMatch[1]) {
    cleaned = labelMatch[1].trim();
  }

  // Strip accidental markdown code fences
  if (cleaned.startsWith('```') && cleaned.endsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  // Strip outer [...] if source did not have outer [...]
  if (
    cleaned.startsWith('[') &&
    cleaned.endsWith(']') &&
    !sourceText.trim().startsWith('[') &&
    !sourceText.trim().endsWith(']')
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  return cleaned;
}

/**
 * Translate a single segment (without newline separators) via glossary, the selected Translation Provider
 * (Custom API Key Provider such as Gemini AI, Google Translate, or MyMemory),
 * while preserving 100% of Android syntax tokens (%s, %d, %1$s, etc.).
 */
export type SuggestionResult = {
  text: string;
  source: TranslationEngine;
  /**
   * Set on the suggestion whose engine reply was rejected for breaking an ICU block.
   * It rides on the result instead of a module-level variable: the editor reads
   * several suggestions per action (`Promise.all` for plural and array items) and a
   * background prediction can be in flight, so a shared flag made one suggestion's
   * rejection describe another suggestion — the alert was wrong in both directions.
   */
  icuRejected?: boolean;
};
