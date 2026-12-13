// "Send the string key" setting: the resource name (the `name` attribute) goes along with the source text as
// context, so the model can tell what the string is for. Off by default. The saved choice is kept when the
// provider changes; it only takes effect for a provider that accepts a prompt or instructions.
import { useSyncExternalStore } from 'react';
import { getActiveProvider } from './translatorCore';

/** How long the explanation under the switch stays visible after it is turned on (same as the batch switch). */
export { PREFETCH_HINT_MS as STRING_KEY_HINT_MS } from './prefetchSettings';

const ENABLED_KEY = 'app_send_string_key_v1';

/**
 * Providers that can take the key as context, and how each one carries it:
 * - gemini: written into the prompt, per string, in single calls and in batch items.
 * - deepl:  appended to the request's `context` field, which DeepL documents as context that is not translated and
 *           is not billed. `context` is per request, so it only goes on single-string calls; a batch would apply one
 *           key to every string in it.
 * - lara:   appended as one more `instructions` entry, which is also per request, so single-string calls only.
 * The free engines (Google, MyMemory) and LibreTranslate have no context field at all and never receive the key.
 */
export const STRING_KEY_PROVIDER_TYPES: readonly string[] = ['gemini', 'deepl', 'lara'];
export const providerAcceptsStringKey = (type: string | undefined): boolean =>
  !!type && STRING_KEY_PROVIDER_TYPES.includes(type);

/** Where a provider takes the key, or null when it cannot take one. */
export type StringKeyTransport = 'prompt' | 'deepl-context' | 'lara-instructions';
export function stringKeyTransport(type: string | undefined): StringKeyTransport | null {
  if (!providerAcceptsStringKey(type)) return null;
  if (type === 'deepl') return 'deepl-context';
  if (type === 'lara') return 'lara-instructions';
  return 'prompt';
}

/**
 * The key appended to the user's own DeepL context. The user's text always stays first and is never replaced; an
 * empty context becomes the key on its own.
 */
export function appendStringKey(context: string | undefined, key: string | undefined): string | undefined {
  const own = (context || '').trim();
  if (!key) return own || undefined;
  return own ? `${own} ${key}` : key;
}

/** The key as one more Lara instruction, after the user's own instructions. */
export function laraInstructionsWithKey(
  instructions: readonly string[] | undefined,
  key: string | undefined
): string[] | undefined {
  const own = (instructions || []).map((i) => i.trim()).filter(Boolean);
  if (!key) return own.length ? own : undefined;
  return [...own, `The source string's resource name is "${key}". Use it as context only and do not translate it.`];
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === ENABLED_KEY) cb();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
};

export function getStringKeyEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setStringKeyEnabled(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
  } catch {
    // ignore: the setting then lasts until the page closes
  }
  emit();
}

export const useStringKeyEnabled = () => useSyncExternalStore(subscribe, getStringKeyEnabled);

const KEY_MAX = 120;

/** A resource name safe to put in a prompt: identifier characters only (Android names are), capped. */
export function cleanStringKey(name: string | undefined): string | undefined {
  const k = (name || '').trim();
  if (!k || k.length > KEY_MAX || !/^[A-Za-z0-9_.\-[\]]+$/.test(k)) return undefined;
  return k;
}

/**
 * The key to send with a request: set only when the option is on, the active provider accepts it and the name
 * is a normal resource name. Everything downstream (cache key, prompt) uses this one answer.
 */
export function effectiveStringKey(name: string | undefined): string | undefined {
  if (!name || !getStringKeyEnabled()) return undefined;
  if (!providerAcceptsStringKey(getActiveProvider().type)) return undefined;
  return cleanStringKey(name);
}
