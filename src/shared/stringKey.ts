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
 * only thing that tells a translator it is a button on the account screen. A full sentence carries its own context
 * and gains nothing. 20 characters is where that line falls in the bundled Android sample: its median string is 19
 * characters, its 75th percentile is 65, and every string at or under 20 there is a one-to-three word label.
 */
export const STRING_KEY_MAX_LABEL_CHARS = 20;

/** True when the text is short enough that the key can change its translation. */
export const stringKeyFitsText = (text: string): boolean =>
  text.trim().length <= STRING_KEY_MAX_LABEL_CHARS;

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
