import { sanitizeDeeplOptions } from '../../shared/deeplOptions';
import { toStoredText } from '../newlines';
import { ResourceItem, SingleStringItem, PluralStringItem, ArrayStringItem } from '../../types';
import { normalizePluralsForLanguage } from '../xmlParser';
import { recordUsage } from './usageMeter';
import { fetchWithTimeout } from '../../shared/translateCore';
import { API_BASE, SuggestionResult, TranslationEngine, activeSourceLang, getActiveProvider, logFallback, stripMetadataLabels } from './translatorCore';
import { cacheKeyFor, cacheSegmentResult, cachedSegmentLookup } from './translatorCache';
import { effectiveStringKey, stringKeyRidesInBatch } from './stringKeySettings';
import { GeminiHttpError } from '../../shared/providerErrors';
import { clearProviderRuntimeErrorOnSuccess, recordModelRuntimeSuccess, reportProviderKeyProblem } from './providerModels';
import { clearEngineLoadFailure, reportEngineLoadFailure } from './engineLoadNotice';
// Public surface of the translation engine. The implementation lives in translatorCore, translatorCache and translatorEngines.
export { LARA_INSTRUCTION_MAX_WORDS, addCustomProvider, getActiveProviderId, getActiveSourceLang, getAllTranslationProviders, getAutoTranslateEnabled, getCustomProviders, isRetryableError, migrateCustomProviderKeys, migrateRemovedProviders, migrateRetiredGeminiModels, parseLaraInstructions, removeCustomProvider, saveCustomProviders, setActiveProviderId, setActiveSourceLang, setAutoTranslateEnabled, testProviderApiKey, updateCustomProvider, withRetry, withTranslationProvider } from './translatorCore';
export type { ProviderEngineType, ProviderTestResult, TranslationProviderConfig } from './translatorCore';
export { cacheKeyFor, clearTranslationCache } from './translatorCache';
export { GTX_STATUS_EVENT, engineLabel, gtxLooksUnavailable } from './engineStatus';

/** The engine stack, loaded the first time something is translated: drawing the app needs none of it. */
type EngineStack = typeof import('./engineStack');
let engineStack: Promise<EngineStack> | null = null;
function engines(): Promise<EngineStack> {
  // One import however many calls ask at once: the promise is shared, and a load that failed (a chunk that
  // did not arrive, a flaky connection) is not kept, so the next translation tries again instead of every
  // later one failing on a cached rejection.
  engineStack ??= import('./engineStack')
    .then((stack) => {
      // A load that succeeds after a failed one takes the banner away again.
      clearEngineLoadFailure();
      return stack;
    })
    .catch((err: unknown) => {
      engineStack = null;
      // The code did not arrive: the banner says the engine is missing instead of leaving the press looking
      // broken, and the next press tries the load again.
      reportEngineLoadFailure();
      throw err;
    });
  return engineStack;
}

/**
 * True when a suggestion was thrown away because it would have damaged an ICU block.
 *
 * Prefer reading `res.icuRejected` off the result: this helper still answers for the
 * caller that has no result in hand (the array/plural branches of the editor), but it
 * is hand-maintained state, so it can only describe the last call to `suggestTranslation`.
 * Pass the result to get the answer for that specific suggestion.
 */
export function suggestionRejectedForIcu(res?: SuggestionResult | null): boolean {
  if (res) return res.icuRejected === true;
  return lastSuggestionRejectedForIcu;
}

/** Mirrors the flag of the most recent `suggestTranslation` call, for callers without a result. */
let lastSuggestionRejectedForIcu = false;

/**
 * True when a suggestion is worth filling into the editor: a real translation, not the
 * unchanged source text handed back when every engine failed or broke an ICU block.
 * The editor uses this in all three Suggest branches so a rejected suggestion leaves the
 * box — and the item's status — exactly as they were, instead of showing English as
 * "translated".
 */
export function isFillableSuggestion(res: SuggestionResult | undefined | null): res is SuggestionResult {
  return Boolean(res && res.text && res.source !== 'heuristic');
}

/**
 * Main translation function that resolves with the highest quality translation available
 * while preserving 100% of Android syntax (%1$s, %1$d, \n, \\n, multiline \n, quotes, etc.)
 */
/**
 * Records a finished suggestion as the "last call" the editor can query without a result,
 * and hands the same value back unchanged. The rejection lives on the result itself, so a
 * parallel suggestion (a plural item's other quantities, the background word prediction)
 * can no longer overwrite the answer for this one.
 */
function finishSuggestion(res: SuggestionResult): SuggestionResult {
  lastSuggestionRejectedForIcu = res.icuRejected === true;
  return res;
}

export async function suggestTranslation(
  sourceText: string,
  targetLang: string,
  targetLocaleName?: string,
  pluralQuantity?: 'zero' | 'one' | 'two' | 'few' | 'many' | 'other',
  /** Aborts the in-flight engine calls (e.g. the user navigated to another string mid-suggestion). */
  signal?: AbortSignal,
  /** The string's resource name (sent as context only when the user turned that option on). */
  stringName?: string
): Promise<SuggestionResult> {
  // Both the shared last-call flag and each result's own flag describe this suggestion.
  lastSuggestionRejectedForIcu = false;
  if (!sourceText || !sourceText.trim()) {
    return { text: '', source: 'glossary' };
  }

  const stack = await engines();
  const baseLang = targetLang.split('-')[0].toLowerCase();
  const directLang = targetLang.toLowerCase();

  // Split by Android newline / tab syntax separators so \n, \\n, and multiline \n are 100% untouched
  const separatorRegex = /(\r?\n\\n\r?\n\\n|\r?\n\\n|\\\\n|\\n\\n|\\n|\r?\n|\\t)/g;
  const parts = sourceText.split(separatorRegex);

  if (parts.length === 1) {
    return finishSuggestion(
      await stack.translateSingleSegment(sourceText, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName)
    );
  }

  // An ICU block that spans a line break cannot be split: each piece would be an unbalanced
  // fragment, invisible to the structural check, so a reply that dropped a clause would be
  // accepted. Such a string is translated whole and checked whole.
  if (stack.hasMultilineIcuBlock(sourceText)) {
    return finishSuggestion(
      await stack.translateSingleSegment(sourceText, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName)
    );
  }

  let overallSource: TranslationEngine = 'glossary';
  let anyPartRejected = false;
  const translatedParts = await Promise.all(
    parts.map(async (part) => {
      if (!part) return part;
      if (separatorRegex.test(part)) {
        separatorRegex.lastIndex = 0;
        return part; // Keep exact \n / \\n / multiline separator untouched
      }
      separatorRegex.lastIndex = 0;
      const res = await stack.translateSingleSegment(part, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName);
      if (res.icuRejected) anyPartRejected = true;
      if (res.source !== 'glossary' && res.source !== 'heuristic') overallSource = res.source;
      return res.text;
    })
  );

  const joined = translatedParts.join('');

  // Safety net for a block that only became unbalanced after the split: verify the
  // assembled text as a whole, and if the pieces damaged the block, retry without
  // splitting. A damaged block is never returned.
  if (sourceText.includes('{') && !stack.validatePlaceholders(sourceText, joined, directLang).valid) {
    return finishSuggestion(
      await stack.translateSingleSegment(sourceText, baseLang, directLang, targetLocaleName, pluralQuantity, signal, stringName)
    );
  }

  return finishSuggestion({ text: joined, source: overallSource, icuRejected: anyPartRejected });
}

// ---------- Batch prewarm for API-key providers ----------
// Plain strings (no format tokens, markup, quotes or line breaks) are sent in groups, so a large file costs a
// few requests instead of one per string. Results go into the same cache the per-string path reads, so
// nothing else changes. Anything not batch-safe keeps the normal path. One function serves every provider;
// a "sender" says how one group is sent (Gemini from the browser, the rest through the server). The first
// failed group stops the rest (see runBatchGroups); the per-string path reports errors.

interface BatchSender {
  /** Fewer strings than this are left to the per-string path (a batch of one has no advantage there). */
  minTexts: number;
  maxTexts: number;
  maxChars?: number;
  /** Sends one group. Returns one entry per text (null = not translated). Throws when the request failed. */
  send: (group: string[], ctx: { startedAt: number }) => Promise<{ translations: Array<string | null>; model?: string }>;
  /** Called after a group answered and the provider is still the active one. */
  onAnswered?: (res: { model?: string }) => void;
  /** Called for a failed group (key problems and logging). */
  onFailure: (err: unknown) => void;
  timeoutMs?: number;
  budgetMs?: number;
}

const SERVER_BATCH_TEXTS = 50;
const SERVER_BATCH_TIMEOUT_MS = 60000;

/** The one step that turns a group reply into cache entries. A reply that is empty, polluted or an echo is dropped. */
function cacheBatchReply(src: string, raw: string | null | undefined, directLang: string, sourceLang: string, provider: ReturnType<typeof getActiveProvider>, stringKey: string | undefined, stack: EngineStack): void {
  if (!raw) return;
  const cleaned = stack.normalizeEngineReply(src, stripMetadataLabels(raw, src));
  if (!cleaned || stack.POLLUTED_RESULT.test(cleaned)) return;
  if (stack.isEchoReply(src, cleaned, directLang.split('-')[0])) return;
  cacheSegmentResult(cacheKeyFor(src, directLang, undefined, sourceLang, stringKey), { text: cleaned, source: provider.type });
}

function batchSenderFor(
  provider: ReturnType<typeof getActiveProvider>,
  directLang: string,
  targetLocaleName: string | undefined,
  sourceLang: string,
  keyOf: (src: string) => string | undefined,
  stack: EngineStack
): BatchSender | null {
  const apiKey = provider.apiKey || '';
  const usage = (providerType: string, group: string[], startedAt: number, tokens?: { inputTokens?: number; outputTokens?: number }) =>
    recordUsage({ providerType, ...tokens, chars: group.join('').length, ms: Date.now() - startedAt });

  if (provider.type === 'gemini') {
    // Gemini is called straight from the browser, so its batches need no server.
    return {
      minTexts: 2,
      maxTexts: stack.GEMINI_BATCH_MAX_TEXTS,
      maxChars: stack.GEMINI_BATCH_MAX_CHARS,
      send: async (group, { startedAt }) => {
        const result = await stack.geminiTranslateBatch({
          apiKey,
          texts: group,
          targetLang: directLang,
          targetLocaleName,
          sourceLang,
          keys: group.map(keyOf),
          model: provider.model,
          thinkingLevel: provider.thinkingLevel,
          onUsage: (u) => usage('gemini', group, startedAt, u),
        });
        return { translations: result.translations, model: result.model };
      },
      onAnswered: (res) => {
        recordModelRuntimeSuccess(provider.id, 'gemini', apiKey, res.model || '');
        clearProviderRuntimeErrorOnSuccess(provider.id);
      },
      onFailure: (err) => {
        logFallback('gemini batch', err);
        // A definite key problem stays on the provider card, as in the per-string path.
        if (err instanceof GeminiHttpError && err.keyProblem) reportProviderKeyProblem(provider.id, err.keyProblem);
      },
    };
  }

  return {
    minTexts: 1, // the server answers a single string with the same one request
    maxTexts: SERVER_BATCH_TEXTS,
    send: async (group, { startedAt }) => {
      const res = await fetchWithTimeout(
        `${API_BASE}/api/providers/translate-batch`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            providerType: provider.type,
            apiKey,
            folderId: provider.folderId,
            targetLang: directLang,
            targetLocaleName,
            sourceLang,
            deeplOptions: provider.type === 'deepl' ? sanitizeDeeplOptions(provider.deeplOptions) : undefined,
            texts: group,
          }),
        },
        SERVER_BATCH_TIMEOUT_MS
      );
      if (!res.ok) throw new Error(`translate-batch ${res.status}`);
      const data = (await res.json()) as { translations?: Array<string | null> };
      const translations = group.map((_, i) => data.translations?.[i] ?? null);
      // Counted only when the reply carries at least one non-empty translation
      if (translations.some((x) => typeof x === 'string' && x.trim())) usage(provider.type, group, startedAt);
      return { translations };
    },
    onFailure: (err) => logFallback('batch', err),
  };
}

export async function prewarmProviderBatch(
  sources: string[],
  targetLang: string,
  targetLocaleName?: string,
  /** The resource name of each source (same order). Sent as context when the user turned that option on. */
  names?: ReadonlyArray<string | undefined>
): Promise<void> {
  const provider = getActiveProvider();
  if (provider.isBuiltIn || !provider.apiKey) return;
  // The key of the first string with each text (a repeated text with another key goes the per-string way).
  const keyBySrc = new Map<string, string | undefined>();
  sources.forEach((src, i) => {
    if (!keyBySrc.has(src)) keyBySrc.set(src, effectiveStringKey(names?.[i], src));
  });
  // Only Gemini carries a key per item of a batch. DeepL and Lara take it in a per-request field, so a string that
  // has a key must take the single-string call that sends it: a batch reply cached under that string's keyed entry
  // would be a translation made without the key, and the single call would then find it and skip the key.
  const ridesInBatch = stringKeyRidesInBatch(provider.type);
  const keyOf = (src: string) => (ridesInBatch ? keyBySrc.get(src) : undefined);
  const needsSingleCall = (src: string) => !ridesInBatch && Boolean(keyBySrc.get(src));

  const directLang = targetLang.toLowerCase();
  const baseLang = directLang.split('-')[0];
  const sourceLang = activeSourceLang;
  const stack = await engines();
  const sender = batchSenderFor(provider, directLang, targetLocaleName, sourceLang, keyOf, stack);
  if (!sender) return;

  // A glossary term keeps its glossary translation (the per-string path answers it) and a cached string is never sent again.
  const pending = stack.selectBatchable(sources).filter(
    (src) =>
      !needsSingleCall(src) &&
      !stack.glossaryMatch(src, directLang, baseLang) &&
      !cachedSegmentLookup(cacheKeyFor(src, directLang, undefined, sourceLang, keyOf(src)))
  );
  if (pending.length < sender.minTexts) return;

  // Project or provider changed meanwhile: results would be cached under the wrong key.
  const changed = () => getActiveProvider().id !== provider.id || activeSourceLang !== sourceLang;
  try {
    await stack.runBatchGroups({
      groups: stack.splitIntoBatches(pending, sender.maxTexts, sender.maxChars),
      timeoutMs: sender.timeoutMs,
      budgetMs: sender.budgetMs,
      shouldStop: changed,
      send: (group) => sender.send(group, { startedAt: Date.now() }),
      onFailure: sender.onFailure,
      onAnswer: (group, res) => {
        // The key is built from the active provider, so another provider's reply must not be cached under it.
        if (getActiveProvider().id !== provider.id) return false;
        sender.onAnswered?.(res);
        group.forEach((src, idx) => cacheBatchReply(src, res.translations[idx], directLang, sourceLang, provider, keyOf(src), stack));
      },
    });
  } catch {
    // Already reported by onFailure; the strings use the per-string path.
  }
}

/**
 * Bulk translates a list of ResourceItems using suggestTranslation with controlled concurrency
 * and live progress reporting. A single item that fails (bad data, an unexpected provider
 * error) never aborts the batch: it keeps its original text and status, `onItemError` is
 * called for it, and the remaining items are still translated and returned.
 */
export async function bulkTranslateItems(
  itemsToTranslate: ResourceItem[],
  targetLang: string,
  targetLocaleName?: string,
  onProgress?: (completed: number, total: number) => void,
  onItemError?: (item: ResourceItem, error: unknown) => void
): Promise<ResourceItem[]> {
  const total = itemsToTranslate.length;
  if (total === 0) return [];

  const normalizedInput = normalizePluralsForLanguage(itemsToTranslate, targetLang);

  // One batch request per 50 plain strings before the per-item pass (no effect for built-in providers)
  const batchSources: string[] = [];
  const batchNames: string[] = [];
  for (const it of normalizedInput) {
    if (it.type === 'string') {
      batchSources.push((it as SingleStringItem).source);
      batchNames.push(it.name);
    } else if (it.type === 'array') {
      for (const ai of (it as ArrayStringItem).items) {
        batchSources.push(ai.source);
        batchNames.push(`${it.name}[${ai.index}]`);
      }
    }
  }
  await prewarmProviderBatch(batchSources, targetLang, targetLocaleName, batchNames);

  const results: ResourceItem[] = new Array(total);
  let completed = 0;

  const translateOneItem = async (item: ResourceItem): Promise<ResourceItem> => {
    if (item.type === 'string') {
      const single = item as SingleStringItem;
      const res = await suggestTranslation(single.source, targetLang, targetLocaleName, undefined, undefined, single.name);
      // `heuristic` = no engine produced a usable reply and the source came back untouched.
      // Keeping it as the target would put English text in a translated file, so the string
      // keeps its previous target (usually empty) and stays in the "Untranslated" filter.
      const rejectedForIcu = res?.source === 'heuristic';
      const targetText = rejectedForIcu ? single.target : res?.text || single.target;
      // When the engines are rejected, the user's own text is kept and still counts as
      // translated; only a string that would have been filled with the English source is
      // left untranslated.
      const hasTranslation = rejectedForIcu
        ? Boolean(targetText.trim())
        : Boolean(targetText.trim()) && res?.source !== undefined;
      return {
        ...single,
        // Suggestions are stored in stored form (\n escapes), like an editor save,
        // so a bulk-translated string and a hand-saved one never export in mixed forms.
        target: toStoredText(targetText),
        status: hasTranslation ? 'translated' : 'untranslated',
        // On rejection the kept text is the user's own, so its previous source and engine
        // stay — recording 'heuristic' as the engine of text no engine produced would be
        // a lie in the other direction.
        translationSource: hasTranslation ? (rejectedForIcu ? single.translationSource : 'ai') : undefined,
        translationEngine: hasTranslation ? (rejectedForIcu ? single.translationEngine : res?.source) : undefined,
      };
    }

    if (item.type === 'plural') {
      const plural = item as PluralStringItem;
      let engineUsed: TranslationEngine | undefined;
      const updatedQuantities = await Promise.all(
        plural.items.map(async (pi) => {
          try {
            const res = await suggestTranslation(pi.source, targetLang, targetLocaleName, pi.quantity, undefined, item.name);
            engineUsed = engineUsed ?? res?.source;
            return {
              ...pi,
              // A rejected quantity keeps its previous target; the English source must not
              // land in the field (same rule as the string path above).
              target: res?.source === 'heuristic' ? pi.target : toStoredText(res?.text || pi.target),
            };
          } catch (err) {
            // One bad quantity keeps its original text; the other quantities still translate.
            logFallback('bulk-plural-item', err);
            onItemError?.(plural, err);
            return pi;
          }
        })
      );
      // A glossary translation is a real translation; only 'heuristic' means nothing usable
      // came back. Targets must also be non-empty, so an empty quantity is not "translated".
      const anyTranslated =
        updatedQuantities.some((pi) => pi.target.trim().length > 0) &&
        engineUsed !== undefined &&
        engineUsed !== 'heuristic';
      return {
        ...plural,
        items: updatedQuantities,
        status: anyTranslated ? 'translated' : 'untranslated',
        translationSource: anyTranslated ? 'ai' : undefined,
        translationEngine: anyTranslated ? engineUsed : undefined,
      };
    }

    if (item.type === 'array') {
      const arr = item as ArrayStringItem;
      let engineUsed: TranslationEngine | undefined;
      const updatedElements = await Promise.all(
        arr.items.map(async (ai) => {
          try {
            const res = await suggestTranslation(ai.source, targetLang, targetLocaleName, undefined, undefined, `${item.name}[${ai.index}]`);
            engineUsed = engineUsed ?? res?.source;
            return {
              ...ai,
              // A rejected element keeps its previous target; the English source must not
              // land in the field (same rule as the string path above).
              target: res?.source === 'heuristic' ? ai.target : toStoredText(res?.text || ai.target),
            };
          } catch (err) {
            // One bad element keeps its original text; the other elements still translate.
            logFallback('bulk-array-item', err);
            onItemError?.(arr, err);
            return ai;
          }
        })
      );
      // Same rule as the plural path: a glossary translation counts, 'heuristic' does not,
      // and empty elements are not "translated".
      const anyTranslated =
        updatedElements.some((ai) => ai.target.trim().length > 0) &&
        engineUsed !== undefined &&
        engineUsed !== 'heuristic';
      return {
        ...arr,
        items: updatedElements,
        status: anyTranslated ? 'translated' : 'untranslated',
        translationSource: anyTranslated ? 'ai' : undefined,
        translationEngine: anyTranslated ? engineUsed : undefined,
      };
    }

    return item;
  };

  // Run with concurrency of 3 to avoid rate limits while remaining fast
  const CONCURRENCY = 3;
  let nextIdx = 0;

  const workers = Array.from({ length: Math.min(CONCURRENCY, total) }, async () => {
    while (nextIdx < total) {
      const currentIdx = nextIdx++;
      const item = normalizedInput[currentIdx];
      try {
        results[currentIdx] = await translateOneItem(item);
      } catch (err) {
        // One bad item must never abort the batch or discard the items already done:
        // it keeps its original text and status, and the batch continues.
        logFallback('bulk-item', err);
        onItemError?.(item, err);
        results[currentIdx] = item;
      }
      completed++;
      onProgress?.(completed, total);
    }
  });

  await Promise.all(workers);
  return results;
}
