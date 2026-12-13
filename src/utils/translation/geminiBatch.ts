// Translates many plain strings in ONE Gemini request, straight from the browser with the user's key.
// prewarmProviderBatch (translator.ts) calls geminiTranslateBatch for the Gemini provider.
//
// Rules this file keeps:
// - Only plain strings go in a batch (no format tokens, markup, quotes, brackets or line breaks).
//   Everything else keeps the single-string path, which has the full syntax protection.
// - One request carries at most GEMINI_BATCH_MAX_TEXTS strings and GEMINI_BATCH_MAX_CHARS characters.
// - Models are tried one after another, never raced: a slow batch must not be sent (and billed) twice.
// - Every returned text is checked on its own. A bad or missing one comes back as null, so the
//   caller sends just that string down the normal path; one bad text never drops the others.
import { debugIgnored } from '../debug';
import {
  BATCH_MAX_CHARS,
  BATCH_MAX_TEXTS,
  BatchFormatError,
  acceptBatchText,
  buildBatchPrompt,
  canStartAnother,
  isBatchSafe,
  parseBatchReply,
  selectBatchable,
  splitIntoBatches,
} from './batchCore';
import { fetchWithTimeout } from '../../shared/translateCore';
import {
  classifyGeminiKeyProblem,
  GeminiHttpError,
  isModelQuotaMessage,
  isModelUnavailableMessage,
  isTransientProviderError,
  parseModelQuotaKind,
} from '../../shared/providerErrors';
import { GEMINI_MODEL_CANDIDATES, GeminiNoModelError, geminiThinkingConfig } from './geminiDirect';

// Same names as before, so callers and tests keep working.
export { acceptBatchText, isBatchSafe, parseBatchReply, selectBatchable, splitIntoBatches };
export const GeminiBatchFormatError = BatchFormatError;

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta';
const BATCH_TIMEOUT_MS = 60000;
// All models of one batch together: a model only starts if it can end inside this (two slow models at most).
const GEMINI_BATCH_BUDGET_MS = 120000;

export const GEMINI_BATCH_MAX_TEXTS = BATCH_MAX_TEXTS;
export const GEMINI_BATCH_MAX_CHARS = BATCH_MAX_CHARS;
/** Default model list for batches: the same names as a single string, never the whole discovery list. */
export const GEMINI_BATCH_DEFAULT_MODELS = GEMINI_MODEL_CANDIDATES;

export interface GeminiBatchOptions {
  apiKey: string;
  /** Strings to translate; the caller passes at most one batch (see splitIntoBatches). */
  texts: readonly string[];
  targetLang: string;
  targetLocaleName?: string;
  sourceLang?: string;
  signal?: AbortSignal;
  /** Pinned model from the provider's settings; tried first. */
  model?: string;
  thinkingLevel?: string;
  /** One resource name per text (undefined for none), sent as context only; set when the user turned that option on. */
  keys?: ReadonlyArray<string | undefined>;
  /** Short list tried after the pinned model. Defaults to GEMINI_BATCH_DEFAULT_MODELS. */
  candidateModels?: string[];
  onUsage?: (u: { model: string; inputTokens?: number; outputTokens?: number; thinkingTokens?: number }) => void;
}

export interface GeminiBatchResult {
  /** One slot per input text, in order: the accepted translation, or null (use the single-string path). */
  translations: Array<string | null>;
  model: string;
}

async function httpError(res: Response): Promise<GeminiHttpError> {
  let apiMessage = '';
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    apiMessage = body?.error?.message || '';
  } catch (err) {
    debugIgnored('geminiBatch', err);
  }
  let message =
    res.status === 401 || res.status === 403
      ? `Gemini: المفتاح غير صالح أو غير مفعّل / Invalid or disabled key (HTTP ${res.status})`
      : res.status === 429
        ? 'Gemini: تجاوزت حد الطلبات، حاول لاحقاً / Rate limit reached (HTTP 429)'
        : `Gemini: فشل الطلب / Request failed (HTTP ${res.status})`;
  if (apiMessage) message = `Gemini: ${apiMessage}`;
  const classified = classifyGeminiKeyProblem(res.status, apiMessage);
  // The same clear one-line messages the single-string path shows for a key problem.
  if (classified === 'expired-key') {
    message = 'Gemini: انتهت صلاحية المفتاح / The API key expired';
  } else if (classified === 'invalid-key') {
    message = 'Gemini: المفتاح غير صالح أو غير مفعّل / The API key is invalid or disabled';
  } else if (classified === 'quota-exhausted') {
    message = "Gemini: انتهت حصة أو رصيد هذا المفتاح / This key's quota or credit is exhausted";
  }
  const modelQuota = isModelQuotaMessage(res.status, apiMessage);
  if (modelQuota) {
    message = "Gemini: هذا النموذج غير متاح لخطتك / This model isn't available for your plan";
  }
  return new GeminiHttpError(
    message,
    res.status,
    isModelUnavailableMessage(res.status, apiMessage || message),
    classified,
    modelQuota,
    modelQuota ? parseModelQuotaKind(apiMessage || message) : undefined
  );
}

async function callModel(model: string, opts: GeminiBatchOptions): Promise<Array<string | null>> {
  const generationConfig: Record<string, unknown> = {
    temperature: 0.1,
    responseMimeType: 'application/json',
    responseSchema: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: { type: 'INTEGER' }, text: { type: 'STRING' } },
        required: ['id', 'text'],
      },
    },
  };
  const thinking = geminiThinkingConfig(opts.thinkingLevel);
  if (thinking) generationConfig.thinkingConfig = thinking;
  const prompt = buildBatchPrompt(opts.texts, opts.targetLang, opts.targetLocaleName, opts.sourceLang, undefined, opts.keys);
  const send = () =>
    fetchWithTimeout(
      `${API_ROOT}/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey.trim() },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        }),
      },
      BATCH_TIMEOUT_MS,
      opts.signal
    );
  let res = await send();
  // A model that does not know its thinking parameter answers 400: drop the setting and retry once
  // (the single-string path does the same), instead of losing the whole batch.
  if (res.status === 400 && thinking) {
    let msg = '';
    try {
      const body = (await res.clone().json()) as { error?: { message?: string } };
      msg = body?.error?.message || '';
    } catch (err) {
      debugIgnored('geminiBatch', err);
    }
    if (/thinking/i.test(msg)) {
      delete generationConfig.thinkingConfig;
      res = await send();
    }
  }
  if (!res.ok) throw await httpError(res);
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
  if (opts.onUsage && data.usageMetadata) {
    try {
      opts.onUsage({
        model,
        inputTokens: data.usageMetadata.promptTokenCount ?? 0,
        outputTokens: data.usageMetadata.candidatesTokenCount ?? 0,
        thinkingTokens: data.usageMetadata.thoughtsTokenCount ?? 0,
      });
    } catch (err) {
      debugIgnored('geminiBatch', err);
    }
  }
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text.trim()) throw new GeminiBatchFormatError('Gemini: استجابة فارغة / Empty batch response');
  return parseBatchReply(text, opts.texts.length);
}

/**
 * Translates one batch. Models are tried in order, one at a time. A model that is gone, over its own
 * quota, overloaded, timed out, or that answers with a broken reply moves on to the next; a key problem
 * or a cancel by the user stops at once. Throws when no model produced a usable reply.
 */
export async function geminiTranslateBatch(opts: GeminiBatchOptions): Promise<GeminiBatchResult> {
  if (!opts.texts.length) return { translations: [], model: '' };
  const models = [
    ...new Set(
      [opts.model, ...(opts.candidateModels?.length ? opts.candidateModels : GEMINI_BATCH_DEFAULT_MODELS)].filter(
        (m): m is string => typeof m === 'string' && m.length > 0
      )
    ),
  ];
  let keyProblem: GeminiHttpError | null = null;
  let modelQuota: GeminiHttpError | null = null;
  let lastError: unknown = null;
  const startedAt = Date.now();
  for (const model of models) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    // A later model only starts if it can still finish inside the call's total time.
    if (lastError && !canStartAnother(startedAt, BATCH_TIMEOUT_MS, GEMINI_BATCH_BUDGET_MS)) break;
    try {
      const raw = await callModel(model, opts);
      const translations = opts.texts.map((src, i) => acceptBatchText(src, raw[i], opts.targetLang));
      return { translations, model };
    } catch (err) {
      if (opts.signal?.aborted) throw err; // the user cancelled: stop, do not fail over
      if (err instanceof GeminiHttpError) {
        if (err.keyProblem) {
          keyProblem = err;
          break; // the key or its quota is the problem, another model will not help
        }
        if (err.modelQuota && !modelQuota) modelQuota = err;
        lastError = err;
        if (err.modelUnavailable || isTransientProviderError(err)) continue; // a model quota is a 429, so it is transient here
        throw err;
      }
      if (err instanceof GeminiBatchFormatError || isTransientProviderError(err)) {
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  if (keyProblem) throw keyProblem;
  if (modelQuota) throw modelQuota;
  if (lastError) throw lastError;
  throw new GeminiNoModelError(
    'Gemini: لا يوجد نموذج متاح لهذا المفتاح حالياً / No Gemini model is available for this key. Check the key in Google AI Studio.'
  );
}
