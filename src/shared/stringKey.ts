// Pure helpers for the "send the string key" option. They live in src/shared because the browser code and the
// Express server both use them, so nothing here may touch React, localStorage or the translation engine.
import type { DeeplOptions } from './deeplOptions';

/** How a provider carries the string key. */
export type StringKeyTransport = 'prompt' | 'deepl-context' | 'lara-instructions';

/**
 * The one place that says which providers can take the key and how:
 * - gemini: written into the prompt, per string, in single calls and in batch items.
 * - deepl:  appended to the request's `context` field, which DeepL documents as context that is not translated and
 *           is not billed. `context` is per request, so it only goes on single-string calls; a batch would apply one
 *           key to every string in it.
 * - lara:   appended as one more `instructions` entry, which is also per request, so single-string calls only.
 * The free engines (Google, MyMemory) and LibreTranslate have no context field at all and never receive the key.
 */
const TRANSPORTS: ReadonlyMap<string, StringKeyTransport> = new Map<string, StringKeyTransport>([
  ['gemini', 'prompt'],
  ['deepl', 'deepl-context'],
  ['lara', 'lara-instructions'],
]);

export const STRING_KEY_PROVIDER_TYPES: readonly string[] = [...TRANSPORTS.keys()];

/** Where a provider takes the key, or null when it cannot take one. */
export function stringKeyTransport(type: string | undefined): StringKeyTransport | null {
  return (type && TRANSPORTS.get(type)) || null;
}

export const providerAcceptsStringKey = (type: string | undefined): boolean => stringKeyTransport(type) !== null;

/**
 * True when the provider can carry a different key for every string of one batch request. Only Gemini can (its
 * batch items hold the key). For the others the key is a per-request field, so a string that has a key must take
 * the single-string call instead of a batch.
 */
export const stringKeyRidesInBatch = (type: string | undefined): boolean => stringKeyTransport(type) === 'prompt';

/**
 * How short a string has to be before the key can change its translation.
 *
 * A bare label - "Delete", "Back", "Save Changes" - says nothing about where it sits, so the resource name is the
 * only thing that tells a translator it is a button on the account screen. A sentence carries its own context and
 * gains nothing from the name, so sending a key for it only buys an extra request.
 *
 * Characters alone do not measure that across scripts: 16 characters is a two-word label in English but a whole
 * sentence in Chinese, where one character is roughly a word. So the limit is measured in display columns - an East
 * Asian wide character counts as two, everything else as one - and capped again by word count for the spaced
 * scripts, where Arabic and Spanish pack more words into the same width than English does.
 *
 * The numbers come from the bundled Android sample: its labels sit at 3 to 16 columns and two words ("Cancel",
 * "Save Changes", "Delete Item", "Retry Connection", "حفظ التغييرات"), and its sentences start above that.
 */
export const STRING_KEY_MAX_LABEL_COLUMNS = 16;
export const STRING_KEY_MAX_LABEL_WORDS = 4;

// East Asian wide and fullwidth ranges, where one character carries about one word.
const WIDE_CHAR = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;

/** Width of the text in display columns: wide characters count double. */
export function displayColumns(text: string): number {
  let columns = 0;
  for (const ch of text) columns += WIDE_CHAR.test(ch) ? 2 : 1;
  return columns;
}

/** True when the text is short enough that the key can change its translation. */
export function stringKeyFitsText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    displayColumns(trimmed) <= STRING_KEY_MAX_LABEL_COLUMNS &&
    trimmed.split(/\s+/).length <= STRING_KEY_MAX_LABEL_WORDS
  );
}

const KEY_MAX = 120;

/** A resource name safe to put in a prompt: identifier characters only (Android names are), capped. */
export function cleanStringKey(name: string | undefined): string | undefined {
  const k = (name || '').trim();
  if (!k || k.length > KEY_MAX || !/^[A-Za-z0-9_.\-[\]]+$/.test(k)) return undefined;
  return k;
}

/**
 * The user's own DeepL context with the key added as its own labelled line. The user's text always stays first
 * and is never replaced; an empty context becomes the labelled key on its own.
 */
export function deeplContextWithKey(context: string | undefined, key: string): string {
  const own = (context || '').trim();
  const line = `String key: ${key}`;
  return own ? `${own}\n${line}` : line;
}

/** The `context` field of a DeepL request: set only when there is a key, built on the user's own context. */
export function deeplContextField(
  options: Pick<DeeplOptions, 'context'> | undefined,
  key: string | undefined
): { context?: string } {
  return key ? { context: deeplContextWithKey(options?.context, key) } : {};
}

/** The key as one more Lara instruction, after the user's own instructions. */
export function laraInstructionsWithKey(instructions: readonly string[] | undefined, key: string): string[] {
  const own = (instructions || []).map((i) => i.trim()).filter(Boolean);
  return [...own, `The source string's resource name is "${key}". Use it as context only and do not translate it.`];
}

/** The Lara options with the key added to their instructions; the options are returned untouched when there is no key. */
export function laraExtrasWithKey<T extends { instructions?: string[] }>(
  extras: T | undefined,
  key: string | undefined
): T | undefined {
  if (!key) return extras;
  return { ...extras, instructions: laraInstructionsWithKey(extras?.instructions, key) } as T;
}
