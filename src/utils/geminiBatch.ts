// Translates many plain strings in ONE Gemini request, straight from the browser with the user's key.
// Not wired into the app yet: prewarmProviderBatch will call geminiTranslateBatch in a later change.
//
// Rules this file keeps:
// - Only plain strings go in a batch (no format tokens, markup, quotes, brackets or line breaks).
//   Everything else keeps the single-string path, which has the full syntax protection.
// - One request carries at most GEMINI_BATCH_MAX_TEXTS strings and GEMINI_BATCH_MAX_CHARS characters.
// - Models are tried one after another, never raced: a slow batch must not be sent (and billed) twice.
// - Every returned text is checked on its own. A bad or missing one comes back as null, so the
//   caller sends just that string down the normal path; one bad text never drops the others.
import { debugIgnored } from './debug';
import { sourceLangName } from '../shared/sourceLang';
import { fetchWithTimeout } from '../shared/translateCore';
import {
  classifyGeminiKeyProblem,
  GeminiHttpError,
  isModelQuotaMessage,
  isModelUnavailableMessage,
  parseModelQuotaKind,
} from '../shared/providerErrors';
import { GEMINI_MODEL_CANDIDATES, GeminiNoModelError, geminiThinkingConfig } from './geminiDirect';
import { noTranslationNeeded } from './noTranslationNeeded';
import { validatePlaceholders } from './placeholderCheck';

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta';
const BATCH_TIMEOUT_MS = 60000;

export const GEMINI_BATCH_MAX_TEXTS = 25;
export const GEMINI_BATCH_MAX_CHARS = 5000;
/** Default short model list for batches: the alias plus one pinned fallback, not the whole discovery list. */
export const GEMINI_BATCH_DEFAULT_MODELS = GEMINI_MODEL_CANDIDATES.slice(0, 2);

const BATCH_UNSAFE = /[%\\<>@[\]{}"\n\r]/;
// Metadata labels and bracketed notes a model sometimes adds; a plain string never contains them.
const POLLUTED_RESULT = /ترجمة المصطلح|INVALID TARGET|MYMEMORY|[[\]]/;

export class GeminiBatchFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiBatchFormatError';
  }
}

/** True for a string that may go into a batch. */
export function isBatchSafe(text: unknown): text is string {
  return (
    typeof text === 'string' &&
    text.length > 0 &&
    text.length <= GEMINI_BATCH_MAX_CHARS &&
    text.trim() === text &&
    !BATCH_UNSAFE.test(text) &&
    !noTranslationNeeded(text)
  );
}

/** Keeps the batch-safe strings, each once, in first-seen order. */
export function selectBatchable(texts: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of texts) {
    if (!isBatchSafe(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/** Splits into requests of at most maxTexts strings and maxChars characters (a long string never shares a full request). */
export function splitIntoBatches(
  texts: readonly string[],
  maxTexts = GEMINI_BATCH_MAX_TEXTS,
  maxChars = GEMINI_BATCH_MAX_CHARS
): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const t of texts) {
    if (current.length && (current.length >= maxTexts || chars + t.length > maxChars)) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(t);
    chars += t.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

/**
 * Reads the model's JSON reply: an array of { id, text }. Returns one slot per source string, null where
 * the reply has no usable entry (unknown or repeated id, non-string text). Throws GeminiBatchFormatError
 * when the reply is not a JSON array at all.
 */
export function parseBatchReply(raw: string, count: number): Array<string | null> {
  let data: unknown;
  try {
    data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new GeminiBatchFormatError('Gemini: ردّ الدفعة ليس JSON صالحاً / The batch reply is not valid JSON');
  }
  if (!Array.isArray(data)) {
    throw new GeminiBatchFormatError('Gemini: ردّ الدفعة ليس قائمة / The batch reply is not a list');
  }
  const out: Array<string | null> = new Array(count).fill(null);
  const taken = new Set<number>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, text } = entry as { id?: unknown; text?: unknown };
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= count) continue;
    if (taken.has(id)) {
      out[id] = null; // the same id twice: nothing says which one is right
      continue;
    }
    taken.add(id);
    out[id] = typeof text === 'string' ? text : null;
  }
  return out;
}

/** A reply text is accepted only when it is non-empty, clean and keeps the source's placeholders. */
export function acceptBatchText(source: string, reply: string | null, targetLang: string): string | null {
  if (typeof reply !== 'string') return null;
  const text = reply.trim();
  if (!text || POLLUTED_RESULT.test(text)) return null;
  // The source is plain text, so the translation must be too: a line break, %, tag, brace, backslash or
  // quote the source never had could break the file or the app's String.format at runtime.
  if (BATCH_UNSAFE.test(text)) return null;
  if (!validatePlaceholders(source, text, targetLang).valid) return null;
  return text;
}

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
  /** Short list tried after the pinned model. Defaults to GEMINI_BATCH_DEFAULT_MODELS. */
  candidateModels?: string[];
  onUsage?: (u: { model: string; inputTokens?: number; outputTokens?: number; thinkingTokens?: number }) => void;
}

export interface GeminiBatchResult {
  /** One slot per input text, in order: the accepted translation, or null (use the single-string path). */
  translations: Array<string | null>;
  model: string;
}

function buildPrompt(texts: readonly string[], targetLang: string, targetLocaleName?: string, sourceLang?: string): string {
  const langLabel = targetLocaleName ? `${targetLocaleName} (${targetLang})` : targetLang;
  const items = JSON.stringify(texts.map((text, id) => ({ id, text })));
  return `Translate each of the following Android strings.xml values from ${sourceLangName(sourceLang)} to ${langLabel}.
Every value is plain text. Translate each one on its own, keep its meaning and tone, and add nothing.
Reply with ONLY a JSON array of objects {"id": number, "text": string}: one object per input, the same id as the input, "text" being the translation. Never merge, split, reorder or skip items.

Input:
${items}`;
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
  const prompt = buildPrompt(opts.texts, opts.targetLang, opts.targetLocaleName, opts.sourceLang);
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

function isTransient(err: unknown): boolean {
  if (err instanceof GeminiHttpError) return err.status >= 500 || err.status === 429;
  if (err instanceof TypeError) return true; // network failure
  return err instanceof DOMException && err.name === 'TimeoutError';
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
  for (const model of models) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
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
        if (err.modelUnavailable || isTransient(err)) continue; // a model quota is a 429, so it is transient here
        throw err;
      }
      if (err instanceof GeminiBatchFormatError || isTransient(err)) {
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
