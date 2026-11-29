// Pieces of a one-request batch that do not depend on the provider: which strings may go in, how they are
// grouped, how the JSON reply is read and which reply texts are accepted. Used by the Gemini batch in the
// browser and by the OpenAI batch on the server, so both apply the same rules.
import { sourceLangName } from '../shared/sourceLang';
import { noTranslationNeeded } from './noTranslationNeeded';
import { validatePlaceholders } from './placeholderCheck';

export const BATCH_MAX_TEXTS = 25;
export const BATCH_MAX_CHARS = 5000;

export const BATCH_UNSAFE = /[%\\<>@[\]{}"\n\r]/;
// Metadata labels and bracketed notes a model sometimes adds; a plain string never contains them.
export const POLLUTED_RESULT = /ترجمة المصطلح|INVALID TARGET|MYMEMORY|[[\]]/;

export class BatchFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BatchFormatError';
  }
}

/** True for a string that may go into a batch. */
export function isBatchSafe(text: unknown): text is string {
  return (
    typeof text === 'string' &&
    text.length > 0 &&
    text.length <= BATCH_MAX_CHARS &&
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
  maxTexts = BATCH_MAX_TEXTS,
  maxChars = BATCH_MAX_CHARS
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
 * the reply has no usable entry (unknown or repeated id, non-string text). Throws BatchFormatError
 * when the reply is not a JSON array at all.
 */
export function parseBatchReply(raw: string, count: number): Array<string | null> {
  let data: unknown;
  try {
    data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new BatchFormatError('ردّ الدفعة ليس JSON صالحاً / The batch reply is not valid JSON');
  }
  // A provider that must answer with a JSON object wraps the list as { "translations": [...] }.
  if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray((data as { translations?: unknown }).translations)) {
    data = (data as { translations: unknown[] }).translations;
  }
  if (!Array.isArray(data)) {
    throw new BatchFormatError('ردّ الدفعة ليس قائمة / The batch reply is not a list');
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

export function buildBatchPrompt(
  texts: readonly string[],
  targetLang: string,
  targetLocaleName?: string,
  sourceLang?: string,
  wrapKey?: string
): string {
  const langLabel = targetLocaleName ? `${targetLocaleName} (${targetLang})` : targetLang;
  const items = JSON.stringify(texts.map((text, id) => ({ id, text })));
  return `Translate each of the following Android strings.xml values from ${sourceLangName(sourceLang)} to ${langLabel}.
Every value is plain text. Translate each one on its own, keep its meaning and tone, and add nothing.
${wrapKey ? `Reply with ONLY a JSON object {"${wrapKey}": [...]} whose array holds` : 'Reply with ONLY a JSON array of'} objects {"id": number, "text": string}: one object per input, the same id as the input, "text" being the translation. Never merge, split, reorder or skip items.

Input:
${items}`;
}

