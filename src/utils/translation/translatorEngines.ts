// Translation engine chain: free engines and provider calls for one segment, with reply normalization.
import { sanitizeDeeplOptions } from '../../shared/deeplOptions';
import { noTranslationNeeded } from '../qa/noTranslationNeeded';
import { countLineBreaks } from '../newlines';
import { ANDROID_LOCALIZATION_DICTIONARY, CASE_INSENSITIVE_GLOSSARY, ARABIC_PLURAL_GLOSSARY } from '../glossary';
import { geminiTranslateDirect } from './geminiDirect';
import { effectiveStringKey } from './stringKeySettings';
import { recordUsage } from './usageMeter';
import { clearProviderRuntimeErrorOnSuccess, recordModelRuntimeSuccess, reportModelDefiniteFailure, reportProviderKeyProblem } from './providerModels';
import { fetchGoogleGtxRaw, fetchWithTimeout, providerHttpError } from '../../shared/translateCore';
import { directCallProviderWithKey } from './directProviders';
import { GeminiHttpError, ProviderKeyError } from '../../shared/providerErrors';
import { libreKeyProblemKind, libreNeedsRecheck, libreSupportsTarget, libreTarget, libreTextTooLong } from '../../shared/libre';
import { FallbackEngine, firedFallbackEngines, isFallbackEngine, reportProviderFallback } from './providerFallbackNotice';
import { splitIcuBlocks, validatePlaceholders } from '../qa/placeholderCheck';
import { API_BASE, SuggestionResult, TranslationEngine, activeSourceLang, decodeHtmlEntities, directProvidersAvailable, getActiveProvider, laraExtrasFor, logFallback, protectSegmentSyntax, restoreSegmentSyntax, serverProvidersAvailable, stripMetadataLabels, testProviderApiKey, toArabicIndicDigits, updateCustomProvider, withRetry } from './translatorCore';
import { cacheKeyFor, cacheSegmentResult, cachedSegmentLookup } from './translatorCache';
/** Outer whitespace of a segment and of a reply. `\s` already covers U+00A0 and U+FEFF. */
const OUTER_WHITESPACE_LEADING = /^\s+/;
const OUTER_WHITESPACE_TRAILING = /\s+$/;
/** A byte-order mark inside a translated core is invisible in the editor and breaks the exported XML. */
const INTERIOR_BOM = /\ufeff/g;

const ENGINE_LABELS: Record<string, string> = {
  google: 'Google',
  gemini: 'Gemini API',
  mymemory: 'MyMemory',
  lara: 'Lara Translate',
  deepl: 'DeepL API',
  libretranslate: 'LibreTranslate',
  glossary: 'Glossary',
  heuristic: 'Heuristic',
};

// The free Google engine uses an unofficial endpoint that can stop working without notice. After a few
// failed requests in a row the UI is told so it can suggest an official or self-hosted provider.
// A reply that arrives but is rejected for its content does not count: the engine answered.
const GTX_FAILURE_THRESHOLD = 3;
let gtxConsecutiveFailures = 0;
// The warning describes the engine NOW, not the last time it was used. Nothing calls GTX while the
// user works with another provider (it is only a fallback), so without an expiry the warning could
// stay on for the whole session after the engine recovered or was never needed again.
const GTX_UNAVAILABLE_WINDOW_MS = 10 * 60 * 1000;
let gtxLastFailureAt = 0;

// One in-flight language-list re-check per instance and target, so a page of strings asking at the
// same moment still costs one request. A failed check is remembered for the session so a dead
// instance is not asked once per string; it is not stored, so a later session tries again.
const libreRechecks = new Map<string, Promise<boolean>>();
const libreRecheckFailed = new Set<string>();

/** One engine in the chain: a name, and the call that asks it for the text. */
export type FallbackStrategy = { engine: TranslationEngine; run: () => Promise<string | null> };

/**
 * Runs the queued fallbacks in parallel, in the order they were queued. A thrown call counts as no
 * answer. Which engines actually reached their request is recorded by the calls themselves, so a
 * strategy that returns before its request is never counted as a hand-off.
 */
export async function runFallbacks(
  strategies: FallbackStrategy[]
): Promise<{ engine: TranslationEngine; text: string | null }[]> {
  return Promise.all(
    strategies.map(async (strategy) => ({
      engine: strategy.engine,
      text: await strategy.run().catch(() => null),
    }))
  );
}

export const GTX_STATUS_EVENT = 'gtx-status-change';

function noteGtxResult(answered: boolean): void {
  const wasUnavailable = gtxLooksUnavailable();
  if (answered) {
    gtxConsecutiveFailures = 0;
  } else {
    // A streak that ended long ago does not count: the next failure starts a new one.
    if (Date.now() - gtxLastFailureAt >= GTX_UNAVAILABLE_WINDOW_MS) gtxConsecutiveFailures = 0;
    gtxConsecutiveFailures += 1;
    gtxLastFailureAt = Date.now();
  }
  const isUnavailable = gtxLooksUnavailable();
  if (wasUnavailable !== isUnavailable && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(GTX_STATUS_EVENT));
  }
}

export function gtxLooksUnavailable(): boolean {
  return (
    gtxConsecutiveFailures >= GTX_FAILURE_THRESHOLD &&
    Date.now() - gtxLastFailureAt < GTX_UNAVAILABLE_WINDOW_MS
  );
}

/** Human-readable name of the engine that produced a suggestion. */
export function engineLabel(engine: string | undefined): string {
  if (!engine) return '';
  return ENGINE_LABELS[engine] ?? engine;
}


/**
 * Some engines answer a source's no-break space (U+00A0, e.g. between a number and its unit) with an
 * ordinary space. The source's separators are put back only when the reply has exactly as many words
 * AND at least one word carries a digit or a format token (`%d`) at the same index as in the source.
 * Word order differs between languages (Arabic puts the unit or the adjective first), so a matching
 * word count alone does not say which two words the separator belonged to. Without an anchor the
 * position is a guess, so the reply is kept as it came.
 */
const NUMERIC_ANCHOR = /[0-9\u0660-\u0669\u06f0-\u06f9%]/;
function restoreInteriorNbsp(source: string, reply: string): string {
  if (!source.includes('\u00a0') || reply.includes('\u00a0')) return reply;
  const srcTokens = source.split(/(\u00a0| )/);
  const srcWords = srcTokens.filter((_, i) => i % 2 === 0);
  const srcSeps = srcTokens.filter((_, i) => i % 2 === 1);
  const replyWords = reply.split(' ');
  if (replyWords.length !== srcWords.length || replyWords.some((w) => w === '')) return reply;
  if (!srcWords.some((w) => NUMERIC_ANCHOR.test(w))) return reply;
  if (srcWords.some((w, i) => NUMERIC_ANCHOR.test(w) !== NUMERIC_ANCHOR.test(replyWords[i]))) return reply;
  return replyWords.reduce((acc, w, i) => (i === 0 ? w : acc + srcSeps[i - 1] + w), '');
}

/**
 * A line break an engine wrote: a real one, or an escaped `\n` that is not itself preceded by an escaped
 * backslash. The lookbehind and the pair group keep `\\n` (backslash, backslash, n) intact: group 1 holds
 * the escaped backslashes in front of the `\n`, which are kept.
 */
const STRAY_BREAK = /\s*(?:\r?\n|((?<!\\)(?:\\\\)*)\\n)\s*/g;

/**
 * Brings an engine reply in line with its source: outer whitespace dropped (the caller puts the
 * SOURCE's own back), a BOM inside the reply dropped, a line break an engine added to a single-line
 * source turned into a space, and a no-break space the engine dropped restored.
 * Pure, so every path that stores an engine reply (the batch prewarm included) goes through it.
 */
export function normalizeEngineReply(source: string, reply: string): string {
  let out = reply
    .replace(OUTER_WHITESPACE_LEADING, '')
    .replace(OUTER_WHITESPACE_TRAILING, '')
    .replace(INTERIOR_BOM, '');
  if (countLineBreaks(source) === 0) {
    out = out.replace(STRAY_BREAK, (_m: string, escapes?: string) => `${escapes ?? ''} `);
  }
  return restoreQuotedPlaceholders(source, restoreInteriorNbsp(source, out));
}

// A placeholder the source wraps in apostrophes (`'{name}'`, a literal at runtime) must stay
// quoted in the translation. Engines freely drop or normalize the apostrophes, which turns the
// literal into live ICU syntax; wrap the bare token back so the suggestion keeps the source's form.
function restoreQuotedPlaceholders(source: string, reply: string): string {
  let out = reply;
  const quoted = source.match(/'\{[A-Za-z0-9_-]+\}'/g);
  if (quoted) {
    for (const form of new Set(quoted)) {
      const token = form.slice(1, -1); // {name}
      // Unwrap double quotes the engine put around the quoted placeholder.
      out = out.replace(new RegExp(`"${form.replace(/[{}']/g, (m) => `\\${m}`)}"`, 'g'), form);
      // Re-wrap the bare token in the source's apostrophes (it may sit inside
      // engine-added double quotes, which the next unwrap pass then removes).
      if (!out.includes(form)) {
        out = out.replace(
          new RegExp(`(?<!')${token.replace(/[{}]/g, (m) => `\\${m}`)}(?!')`, 'g'),
          form
        );
        out = out.replace(new RegExp(`"${form.replace(/[{}']/g, (m) => `\\${m}`)}"`, 'g'), form);
      }
    }
  }
  // Any double-quote marks left over were added by the engine; when the source has
  // none, convert each pair to the source's own '' doubled-apostrophe style, or
  // drop them entirely when the source does not quote with apostrophes either.
  if (!source.includes('"')) {
    out = source.includes("''") ? out.replace(/"([^"]*)"/g, "''$1''").replace(/"/g, '') : out.replace(/"/g, '');
  }
  return out;
}

/**
 * The fixed Android UI term for a segment (exact or case-insensitive), or undefined. Shared by the
 * single-string path and the batch prewarm, so a glossary term is never sent to a paid provider and a
 * cached batch reply never takes its place.
 */
export function glossaryMatch(coreText: string, directLang: string, baseLang: string): string | undefined {
  const item = ANDROID_LOCALIZATION_DICTIONARY[coreText] || CASE_INSENSITIVE_GLOSSARY[coreText.toLowerCase()];
  return item ? item[directLang] || item[baseLang] || undefined : undefined;
}

export async function translateSingleSegment(
  segment: string,
  baseLang: string,
  directLang: string,
  targetLocaleName?: string,
  pluralQuantity?: 'zero' | 'one' | 'two' | 'few' | 'many' | 'other',
  signal?: AbortSignal,
  /** The string's resource name. It is sent as context only when the user turned that option on. */
  stringName?: string
): Promise<SuggestionResult> {
  // Nothing a translator could change (digits, symbols, a lone placeholder, an email or URL):
  // return it as is, before the cache and before any request.
  if (noTranslationNeeded(segment)) return { text: segment, source: 'glossary' };
  const stringKey = effectiveStringKey(stringName, segment);
  const key = cacheKeyFor(segment, directLang, pluralQuantity, undefined, stringKey);
  const cached = cachedSegmentLookup(key);
  if (cached) return cached;
  const result = await translateSingleSegmentUncached(segment, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName);
  cacheSegmentResult(key, result);
  return result;
}

/** Removes ICU placeholders, format tokens, HTML tags, `#`, and `\n`/`\t` escapes, leaving the human-readable words. */
function stripNonText(body: string): string {
  return body
    .replace(/\{[^{}]*\}/g, '')
    .replace(/%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]/gi, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/#/g, '')
    .replace(/\\n|\\t/g, ' ');
}

/** True when a clause body holds human-readable words worth translating, as opposed
 * to pure syntax (`{count}`, `%s`, `#`, an HTML tag, a quoted literal like `'#'`). */
function hasTranslatableText(body: string): boolean {
  return /[\p{L}\p{N}]/u.test(stripNonText(body));
}

/**
 * True when an engine reply is the source text handed back unchanged: the engine
 * did not translate anything. Only Latin letters count as translatable text — a
 * segment with no Latin letters (a number, a lone placeholder, text already in a
 * non-Latin script) has nothing an engine could change, so echoing it is correct.
 * The source language is English (the MyMemory pair is hard-coded en|... and the
 * GTX call sets sl=en); an English target has nothing to change either, so
 * echoes are accepted there. Whitespace is collapsed for the comparison, so an
 * engine that merely re-flows the source still counts as an echo.
 */
export function isEchoReply(sourceText: string, candidateText: string, baseLang: string): boolean {
  if (baseLang === 'en') return false;
  if (!/[A-Za-z]/.test(stripNonText(sourceText))) return false;
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return norm(candidateText) === norm(sourceText);
}

/**
 * Phase 3: translates a string that contains ICU MessageFormat blocks piece by piece,
 * for engines that cannot be instructed.
 *
 * A machine-translation engine translates the block's keywords (`select` → `حدد`),
 * so a whole-block reply is always rejected by the structural check; the AI providers
 * never reach this, because their whole-string reply (they see the original text)
 * already succeeds. Here the structure — variable name, format type, clause keywords,
 * `offset:`, `=0`/`=1` selectors, `#` — is copied from the source verbatim, and only
 * the surrounding text and each clause body are translated, each on its own through
 * the normal engine chain. A body whose translation is unusable (or would lose a `#`)
 * keeps its source text instead of failing the whole string. The assembled result is
 * checked structurally before it is returned, so a damaged block can never slip through.
 * Returns null when nothing could be translated.
 */
async function translateIcuPerClause(
  coreText: string,
  baseLang: string,
  directLang: string,
  targetLocaleName?: string,
  pluralQuantity?: 'zero' | 'one' | 'two' | 'few' | 'many' | 'other',
  signal?: AbortSignal,
  stringName?: string
): Promise<{ text: string; source: TranslationEngine } | null> {
  const parts = splitIcuBlocks(coreText);
  if (!parts) return null;
  let overallSource: TranslationEngine = 'glossary';
  let translatedAny = false;
  /**
   * Set when text OUTSIDE a block kept its source language. A clause body that fails is kept
   * on purpose (the block is still valid ICU and the user can fix one short phrase), but text
   * outside a block is the sentence the user actually reads: assembling a half-English string
   * and returning it as a `google` result made the bulk path save it with status 'translated',
   * which hid it from the "Untranslated" filter while it still read English. That is not a
   * translation, so the attempt fails and the normal fallback takes over.
   */
  let surroundingLeftUntranslated = false;
  const out: string[] = [];
  for (const part of parts) {
    if (part.kind === 'text') {
      if (!part.text.trim()) {
        out.push(part.text);
        continue;
      }
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      // Measured per part, not per string: a text run next to a placeholder is its own segment, so a short run of a
      // long string can carry the key on its own. That is intended — the run is what the translator reads, and a run
      // that short is exactly the case where the name helps. The cache follows the same split (key from the run), so
      // this path and the single-string path never collide on a different key for the same text.
      const res = await translateSingleSegment(part.text, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName);
      const translated = res.source !== 'heuristic' && Boolean(res.text.trim()) && res.text !== part.text;
      if (translated) {
        if (res.source !== 'glossary') overallSource = res.source;
        translatedAny = true;
        out.push(res.text);
      } else {
        // Punctuation-only runs ("!", "…", " — ") legitimately come back unchanged.
        if (hasTranslatableText(part.text)) surroundingLeftUntranslated = true;
        out.push(part.text);
      }
      continue;
    }
    // Block: rebuild from the source, translating each clause body on its own.
    const bodies = part.bodies ?? [];
    let rebuilt = '';
    let cursor = 0;
    for (const body of bodies) {
      const bodyText = part.text.slice(body.start, body.end);
      rebuilt += part.text.slice(cursor, body.start);
      let replacement = bodyText;
      if (hasTranslatableText(bodyText)) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const res = await translateSingleSegment(bodyText, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName);
        const hashCount = (s: string) => (s.match(/#/g) || []).length;
        if (
          res.source !== 'heuristic' &&
          res.text &&
          res.text !== bodyText &&
          hashCount(res.text) === hashCount(bodyText)
        ) {
          replacement = res.text;
          if (res.source !== 'glossary') overallSource = res.source;
          translatedAny = true;
        }
      }
      rebuilt += replacement;
      cursor = body.end;
    }
    rebuilt += part.text.slice(cursor);
    out.push(rebuilt);
  }
  if (!translatedAny || surroundingLeftUntranslated) return null;
  const assembled = out.join('');
  if (!validatePlaceholders(coreText, assembled, directLang).valid) return null;
  return { text: assembled, source: overallSource };
}

async function translateSingleSegmentUncached(
  segment: string,
  baseLang: string,
  directLang: string,
  targetLocaleName?: string,
  pluralQuantity?: 'zero' | 'one' | 'two' | 'few' | 'many' | 'other',
  signal?: AbortSignal,
  stringName?: string
): Promise<SuggestionResult> {
  const stringKey = effectiveStringKey(stringName, segment);
  // The outer whitespace is captured and put back by wrapResult, so a translation keeps
  // the segment's exact surroundings. It must include line breaks, not just spaces and
  // tabs: trim() strips them, and a multiline segment (a pretty-printed ICU block) would
  // otherwise come back short on line breaks — the app's own suggestion then failed the
  // line-break save gate (source 6 breaks, suggestion 4).
  const leadingMatch = segment.match(OUTER_WHITESPACE_LEADING);
  const trailingMatch = segment.match(OUTER_WHITESPACE_TRAILING);
  const leadingSpace = leadingMatch ? leadingMatch[0] : '';
  const trailingSpace = trailingMatch ? trailingMatch[0] : '';

  const trimmed = segment.trim();
  if (!trimmed) {
    return { text: segment, source: 'glossary' };
  }

  // If the segment is purely an Android resource reference (e.g. @string/limit_data_usage_none_description)
  // or purely a format token (e.g. %1$s), return it untouched
  if (/^(@(?:string|plurals|array)\/[a-zA-Z0-9_]+|%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%])$/.test(trimmed)) {
    return { text: segment, source: 'glossary' };
  }

  // Check if entire segment is wrapped in unescaped quotes "..." (like "Loading requested content")
  const hasOuterUnescapedQuotes =
    trimmed.length >= 2 &&
    trimmed.startsWith('"') &&
    trimmed.endsWith('"') &&
    !trimmed.startsWith('\\"');
  const coreText = hasOuterUnescapedQuotes ? trimmed.slice(1, -1) : trimmed;

  /**
   * Runs on every engine reply BEFORE the ICU gate, so the text that is judged is the text that is
   * returned. See `normalizeEngineReply`.
   */
  const postProcess = (translatedCore: string): string => normalizeEngineReply(coreText, translatedCore);

  /** A reply must keep the source's number of line breaks, or the app's own save gate refuses it. */
  const changesLineBreaks = (candidate: string): boolean => countLineBreaks(candidate) !== countLineBreaks(coreText);

  const wrapResult = (translatedCore: string) => {
    const core = hasOuterUnescapedQuotes
      ? translatedCore.replace(/^\\?"|\\?"$/g, '')
      : translatedCore;
    const withQuotes = hasOuterUnescapedQuotes ? `"${core}"` : core;
    return `${leadingSpace}${withQuotes}${trailingSpace}`;
  };

  const activeProvider = getActiveProvider();

  // 0. Check Arabic plural 6-form glossary if pluralQuantity is provided
  if (baseLang === 'ar' && pluralQuantity && ARABIC_PLURAL_GLOSSARY[coreText]) {
    const pluralMatch = ARABIC_PLURAL_GLOSSARY[coreText][pluralQuantity];
    if (pluralMatch) {
      return { text: wrapResult(pluralMatch), source: 'glossary' };
    }
  }

  // 1. Instant check in Android UI Glossary (exact or case-insensitive) for every provider, not
  // only the built-in ones: these are fixed UI terms, so this costs no request and no tokens.
  const glossaryText = glossaryMatch(coreText, directLang, baseLang);
  if (glossaryText) {
    return { text: wrapResult(glossaryText), source: 'glossary' };
  }

  const { cleanText, tokens, usesEscapedDoubleQuotes } = protectSegmentSyntax(coreText);

  /**
   * Rejects a reply that would break the ICU block structure (a dropped `other`, a lost
   * brace, a translated clause keyword). The AI providers check this inside their own
   * callers; the plain machine-translation engines rewrite braces freely, so the check has
   * to happen here for every engine. Only strings that actually contain an ICU block are
   * checked, so the common path pays nothing.
   */
  // A reply that breaks the block was seen for THIS segment. It travels out on the
  // result (see `SuggestionResult.icuRejected`), never through a shared variable.
  let icuRejectedHere = false;

  const breaksIcuStructure = (candidate: string): boolean => {
    if (!coreText.includes('{')) return false;
    if (validatePlaceholders(coreText, candidate, directLang).valid) return false;
    // Remembered on the result so the editor can explain why no suggestion was offered.
    icuRejectedHere = true;
    return true;
  };

  // Helper to reject polluted crowdsourced TM entries (e.g. "[ترجمة المصطلح: Install]")
  const isPollutedTranslation = (candidate: string): boolean => {
    const c = candidate.trim();
    if (!c) return true;
    if (
      c.includes('ترجمة المصطلح') ||
      c.includes('INVALID TARGET LANGUAGE') ||
      c.includes('MYMEMORY WARNING')
    ) {
      return true;
    }
    // Reject if wrapped in [...] when original source had no brackets
    if (
      c.startsWith('[') &&
      c.endsWith(']') &&
      !coreText.startsWith('[') &&
      !coreText.endsWith(']')
    ) {
      return true;
    }
    return false;
  };

  /**
   * One GET to the instance's own /languages, the first time a stored list says this target is
   * missing. It costs no translation. True means the instance now offers the target, so the caller
   * can use it; false means skip as before. The answer is stored: a target that is still missing is
   * never asked about again, and a failed check is retried once in a later session, not per string.
   */
  const refreshLibreTargetOnce = async (): Promise<boolean> => {
    const info = activeProvider.libreInstance;
    if (!libreNeedsRecheck(info, directLang) || !info) return false;
    const wanted = libreTarget(directLang);
    const key = `${activeProvider.id}:${wanted}`;
    const running = libreRechecks.get(key);
    if (running) return running;
    if (libreRecheckFailed.has(key)) return false;
    const run = (async () => {
      try {
        const result = await testProviderApiKey('libretranslate', '', activeProvider.folderId);
        const fresh = result?.libreInstance;
        if (!fresh) {
          // The check itself failed: skip now, and do not record anything so a later session retries.
          libreRecheckFailed.add(key);
          return false;
        }
        const supported = libreSupportsTarget(fresh, directLang);
        const asked = info.recheckedTargets || [];
        updateCustomProvider(activeProvider.id, {
          libreInstance: { ...fresh, recheckedTargets: supported ? asked : [...asked, wanted] },
        });
        return supported;
      } catch {
        libreRecheckFailed.add(key);
        return false;
      } finally {
        libreRechecks.delete(key);
      }
    })();
    libreRechecks.set(key, run);
    return run;
  };

  // Helper for custom API key providers (DeepL, Lara, ...). Always needs the user's key.
  const tryCustomProvider = async (): Promise<string | null> => {
    if (!activeProvider.apiKey) {
      return null;
    }
    // A text past the instance's own limit can only be refused, so skip the provider instead of
    // spending a request that must fail. The next engine gets the segment.
    if (activeProvider.type === 'libretranslate' && libreTextTooLong(activeProvider.libreInstance, coreText)) {
      return null;
    }
    // An instance that does not offer this target language refuses every text, so skip it and let
    // the next engine answer instead of spending one failed request per string. A stored list can be
    // stale (a private instance may have added the language since), so the first skip asks the
    // instance once, and remembers the answer on the provider.
    if (
      activeProvider.type === 'libretranslate' &&
      !libreSupportsTarget(activeProvider.libreInstance, directLang)
    ) {
      if (!(await refreshLibreTargetOnce())) return null;
    }
    // Narrowed once here so the retry closures below keep a string-typed key.
    const providerApiKey = activeProvider.apiKey;
    // Gemini has its own dedicated direct caller
    if (activeProvider.type === 'gemini') {
      return tryGeminiDirect();
    }

    // 1. Server first when reachable
    if (serverProvidersAvailable()) {
      const serverStartedAt = Date.now();
      try {
        const pRes = await withRetry(() =>
          fetchWithTimeout(
            `${API_BASE}/api/providers/translate`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                providerType: activeProvider.type,
                apiKey: activeProvider.apiKey,
                folderId: activeProvider.folderId,
                sourceText: coreText,
                targetLang: directLang,
                targetLocaleName,
                pluralQuantity,
                laraMode: activeProvider.type === 'lara' ? activeProvider.laraMode : undefined,
                laraEffort: activeProvider.type === 'lara' ? activeProvider.laraEffort : undefined,
                laraInstructions: activeProvider.type === 'lara' ? activeProvider.laraInstructions : undefined,
                laraNoTrace: activeProvider.type === 'lara' ? activeProvider.laraNoTrace : undefined,
                laraStyle: activeProvider.type === 'lara' ? activeProvider.laraStyle : undefined,
                deeplOptions: activeProvider.type === 'deepl' ? sanitizeDeeplOptions(activeProvider.deeplOptions) : undefined,
                sourceLang: activeSourceLang,
                // Only providers whose API can carry it get the key, and only on this single-string path.
                stringKey,
              }),
            },
            activeProvider.type === 'lara' && activeProvider.laraMode === 'think' ? 70000 : 25000,
            signal
          )
        );
        if (!pRes.ok) {
          // The server names a definite key problem (invalid key, exhausted quota) so it can stay on the card.
          const failure = (await pRes.json().catch(() => null)) as { errorKind?: string } | null;
          if (failure?.errorKind === 'quota-or-limit' || failure?.errorKind === 'invalid-key') {
            reportProviderKeyProblem(activeProvider.id, failure.errorKind);
          }
          throw providerHttpError('server provider', pRes.status);
        }
        const pData = (await pRes.json()) as { translatedText?: string };
        if (pData && typeof pData.translatedText === 'string' && pData.translatedText.trim()) {
          const cleaned = stripMetadataLabels(pData.translatedText, coreText);
          if (cleaned && !isPollutedTranslation(cleaned)) {
            // Counted only for a usable reply (not empty, not polluted)
            recordUsage({ providerType: activeProvider.type, chars: coreText.length, ms: Date.now() - serverStartedAt });
            const restored = postProcess(restoreSegmentSyntax(cleaned, tokens, usesEscapedDoubleQuotes));
            if (!breaksIcuStructure(restored) && !changesLineBreaks(restored) && !isEchoReply(coreText, restored, baseLang)) {
              clearProviderRuntimeErrorOnSuccess(activeProvider.id);
              return restored;
            }
          }
        }
      } catch (err) {
        logFallback('server provider', err);
      }
    }

    // 2. Direct client translation, native app only (CapacitorHttp bypasses CORS)
    if (!directProvidersAvailable()) return null;
    try {
      const directStartedAt = Date.now();
      const directResult = await withRetry(() =>
        directCallProviderWithKey(
          activeProvider.type,
          providerApiKey,
          coreText,
          directLang,
          targetLocaleName,
          pluralQuantity,
          activeProvider.folderId,
          laraExtrasFor(activeProvider),
          activeSourceLang,
          activeProvider.type === 'deepl' ? sanitizeDeeplOptions(activeProvider.deeplOptions) : undefined,
          stringKey
        )
      );
      if (directResult && directResult.translatedText) {
        const cleaned = stripMetadataLabels(directResult.translatedText, coreText);
        if (cleaned && !isPollutedTranslation(cleaned)) {
          const restored = postProcess(restoreSegmentSyntax(cleaned, tokens, usesEscapedDoubleQuotes));
          if (!breaksIcuStructure(restored) && !changesLineBreaks(restored) && !isEchoReply(coreText, restored, baseLang)) {
            recordUsage({ providerType: activeProvider.type, chars: coreText.length, ms: Date.now() - directStartedAt });
            clearProviderRuntimeErrorOnSuccess(activeProvider.id);
            return restored;
          }
        }
      }
    } catch (err) {
      logFallback('direct provider', err);
      if (err instanceof ProviderKeyError) reportProviderKeyProblem(activeProvider.id, err.keyProblem);
      // A LibreTranslate instance names its own key and rate-limit problems; keep them on the card.
      const libreProblem = libreKeyProblemKind(err);
      if (libreProblem) reportProviderKeyProblem(activeProvider.id, libreProblem);
    }

    return null;
  };

  // Gemini AI (added as an API key provider): called straight from this browser with the user's own key (never via our server).
  const tryGeminiDirect = async (): Promise<string | null> => {
    // Only the selected Gemini provider's key is used, and only for Gemini. Other keys never go to Google.
    const userGeminiKey = activeProvider.type === 'gemini' ? activeProvider.apiKey : undefined;
    if (!userGeminiKey) return null;

    try {
      const startedAt = Date.now();
      const translated = await geminiTranslateDirect({
        onUsage: (u) => recordUsage({ providerType: 'gemini', ...u, chars: coreText.length, ms: Date.now() - startedAt }),
        apiKey: userGeminiKey,
        sourceText: coreText,
        targetLang: directLang,
        targetLocaleName,
        pluralQuantity,
        stringKey,
        signal,
        sourceLang: activeSourceLang,
        model: activeProvider.type === 'gemini' ? activeProvider.model : undefined,
        thinkingLevel: activeProvider.type === 'gemini' ? activeProvider.thinkingLevel : undefined,
        // A definite answer about a model (gone, or its quota not on the plan) moves it to the
        // picker's unavailable group and shows it on the card; transient failures never do.
        onModelDefiniteFailure: (model, kind, quotaKind) =>
          reportModelDefiniteFailure(activeProvider.id, 'gemini', userGeminiKey, model, kind, quotaKind),
        // A suggest that succeeds with any model records it as tested-and-working, which floats
        // it to the top of the picker and clears a stale quota line the moment the quota resets.
        onModelSuccess: (model) =>
          recordModelRuntimeSuccess(activeProvider.id, 'gemini', userGeminiKey, model),
        // When the picked model is definitely out and another model translated, the saved
        // selection moves to the model that actually did the work.
        onModelFailover: (model) => {
          recordModelRuntimeSuccess(activeProvider.id, 'gemini', userGeminiKey, model);
          updateCustomProvider(activeProvider.id, { model });
        },
      });
      const cleanedAi = stripMetadataLabels(translated, coreText);
      if (cleanedAi && !isPollutedTranslation(cleanedAi)) {
        const restored = postProcess(restoreSegmentSyntax(cleanedAi, tokens, usesEscapedDoubleQuotes));
        if (!breaksIcuStructure(restored) && !changesLineBreaks(restored) && !isEchoReply(coreText, restored, baseLang)) {
          clearProviderRuntimeErrorOnSuccess(activeProvider.id);
          return restored;
        }
      }
    } catch (err) {
      logFallback('gemini', err);
      // A definite key problem (invalid/expired key, exhausted quota) must not fall back to the
      // free engines silently: it stays on the provider card until the key works again.
      if (err instanceof GeminiHttpError && err.keyProblem) {
        reportProviderKeyProblem(activeProvider.id, err.keyProblem);
      }
    }
    return null;
  };

  // The free engines whose request actually left in this run. The note reports these, not the ones
  // that were merely queued, so an engine the run skips or short-circuits is never named.
  const fallbackFired = new Set<FallbackEngine>();

  // Helper for Google Translate GTX neural endpoint (unofficial; shared with the server)
  const tryGoogleGtx = async (): Promise<string | null> => {
    // A run cancelled before the call is not a hand-off, the same rule MyMemory follows.
    if (signal?.aborted) return null;
    // Marked once for the whole call, retries included: the first attempt is the hand-off.
    // Only the request decides whether the engine is reachable. A request that throws (network,
    // HTTP error, a non-JSON page such as a consent or "sorry" page) is a failure.
    let combined: string;
    try {
      fallbackFired.add('google');
      combined = await withRetry(() => fetchGoogleGtxRaw(cleanText, directLang, 5000, signal, activeSourceLang));
    } catch (err) {
      logFallback('google', err);
      noteGtxResult(false);
      return null;
    }
    // An empty reply is not an answer: a valid response with no text would otherwise reset the
    // counter forever, and the warning would never show for an engine that translates nothing.
    // A reply the ICU or line-break gates reject still counts as an answer, since the engine did
    // produce text.
    noteGtxResult(combined.trim() !== '');
    // Processing errors are bugs in this app, not an outage of the engine, so they are not counted.
    try {
      const decoded = stripMetadataLabels(decodeHtmlEntities(combined), coreText);
      if (decoded && !isPollutedTranslation(decoded)) {
        const restored = postProcess(restoreSegmentSyntax(decoded, tokens, usesEscapedDoubleQuotes));
        // An echo still counted as an answer above: the engine replied, it just did not translate.
        if (!breaksIcuStructure(restored) && !changesLineBreaks(restored) && !isEchoReply(coreText, restored, baseLang)) {
          return restored;
        }
      }
    } catch (err) {
      logFallback('google', err);
    }
    return null;
  };

  // Helper for MyMemory API
  const tryMyMemory = async (): Promise<string | null> => {
    try {
      const langPair = `${activeSourceLang}|${baseLang}`;
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(cleanText)}&langpair=${langPair}`;

      // One fresh timeout per attempt: a retried fetch must not reuse an already-aborted signal.
      const fetchOnce = async (): Promise<Response> => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6000);
        const onOuterAbort = () => controller.abort();
        if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'CancelledError' }); // not retried
        // Marked here, after the cancel check: a call that never left is not a hand-off.
        fallbackFired.add('mymemory');
        signal?.addEventListener('abort', onOuterAbort, { once: true });
        try {
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok) throw providerHttpError('MyMemory', response.status);
          return response;
        } finally {
          clearTimeout(timeoutId);
          signal?.removeEventListener('abort', onOuterAbort);
        }
      };

      const response = await withRetry(fetchOnce);
      const data = await response.json();
      if (data && data.responseData && data.responseData.translatedText) {
        let rawResult = stripMetadataLabels(decodeHtmlEntities(data.responseData.translatedText), coreText);

        const hasAllTokens = (textToCheck: string) =>
          tokens.every(
            (tk) =>
              textToCheck.includes(tk.surrogateId) ||
              textToCheck.includes(toArabicIndicDigits(tk.surrogateId)) ||
              textToCheck.includes(tk.rawToken)
          );

        if (
          (isPollutedTranslation(rawResult) || (tokens.length > 0 && !hasAllTokens(rawResult))) &&
          Array.isArray(data.matches)
        ) {
          const betterMatch = data.matches.find((m: { translation?: string }) => {
            if (!m || typeof m.translation !== 'string') return false;
            const decoded = stripMetadataLabels(decodeHtmlEntities(m.translation), coreText);
            if (isPollutedTranslation(decoded)) return false;
            return tokens.length === 0 || hasAllTokens(decoded);
          });
          if (betterMatch && betterMatch.translation) {
            rawResult = stripMetadataLabels(decodeHtmlEntities(betterMatch.translation), coreText);
          }
        }

        if (!isPollutedTranslation(rawResult)) {
          const finalResult = postProcess(restoreSegmentSyntax(rawResult, tokens, usesEscapedDoubleQuotes));
          if (finalResult && !breaksIcuStructure(finalResult) && !changesLineBreaks(finalResult) && !isEchoReply(coreText, finalResult, baseLang)) {
            return finalResult;
          }
        }
      }
    } catch (error) {
      console.warn('Machine translation fetch failed, using fallback:', error);
    }
    return null;
  };

  // Engine chain for the selected provider. The primary engine runs first. Only if it fails do the
  // fallbacks run, in parallel, and the highest-priority success wins. Gemini is used only when it is the
  // selected provider, so other providers' suggestions never call it.
  type Strategy = FallbackStrategy;
  let strategies: Strategy[];
  if (!activeProvider.isBuiltIn) {
    strategies =
      activeProvider.type === 'gemini'
        ? [{ engine: 'gemini', run: tryGeminiDirect }, { engine: 'google', run: tryGoogleGtx }, { engine: 'mymemory', run: tryMyMemory }]
        : [
            { engine: activeProvider.type, run: tryCustomProvider },
            { engine: 'google', run: tryGoogleGtx },
            { engine: 'mymemory', run: tryMyMemory },
          ];
  } else if (activeProvider.type === 'mymemory') {
    strategies = [{ engine: 'mymemory', run: tryMyMemory }, { engine: 'google', run: tryGoogleGtx }];
  } else {
    strategies = [{ engine: 'google', run: tryGoogleGtx }, { engine: 'mymemory', run: tryMyMemory }];
  }

  // Google's free endpoint translates the ICU keywords themselves ("plural" becomes "جمع"), so its
  // reply to a whole message with an ICU block is always rejected by the structure check. Asking it
  // wastes a request (and its wait); the per-clause pass below still uses it on plain clause bodies.
  if (coreText.includes('{') && splitIcuBlocks(coreText)) {
    const withoutGoogle = strategies.filter((st) => st.engine !== 'google');
    if (withoutGoogle.length > 0) strategies = withoutGoogle;
  }

  // A reply from these strategies already passed `breaksIcuStructure`: whatever an
  // earlier engine broke, this suggestion is good, so it carries no rejection.
  const primary = strategies[0];
  const primaryResult = await primary.run().catch(() => null);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (primaryResult) {
    return { text: wrapResult(primaryResult), source: primary.engine };
  }
  const fallbackStrategies = strategies.slice(1);
  const fallbacks = await runFallbacks(fallbackStrategies);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  // The chosen provider did not answer, so every fallback whose request left received the text - in
  // parallel, not one after another. The note names all of them, not just the winner: a user who
  // picked a private instance is entitled to know where the words actually went. An engine that was
  // queued but never reached its request is left out, so the note cannot claim a call that did not
  // happen.
  const queuedFallbacks = fallbackStrategies.map((strategy) => strategy.engine).filter(isFallbackEngine);
  const fallbackEngines = firedFallbackEngines(queuedFallbacks, fallbackFired);
  if (!activeProvider.isBuiltIn && fallbackEngines.length > 0) {
    reportProviderFallback(activeProvider.name, fallbackEngines);
  }
  const winner = fallbacks.find((f): f is { engine: TranslationEngine; text: string } => Boolean(f.text));
  if (winner) {
    return { text: wrapResult(winner.text), source: winner.engine };
  }

  // 3b. Phase 3: translate an ICU block piece by piece. The machine-translation
  // engines translate the block's keywords, so a whole-block reply is always
  // rejected by the structural check above; translating the surrounding text and
  // each clause body on their own keeps the structure from the source instead.
  // AI providers never reach this: their whole-string reply already succeeds.
  if (coreText.includes('{')) {
    const perClause = await translateIcuPerClause(coreText, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName);
    if (perClause) return { text: wrapResult(perClause.text), source: perClause.source };
  }

  // 4. Fallback Heuristic. Nothing usable came back, so the rejection (if any) is the
  // reason no suggestion is offered, and it describes this segment only.
  return { text: segment, source: 'heuristic', icuRejected: icuRejectedHere };
}
