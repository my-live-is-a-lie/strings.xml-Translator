// "Send the string key" setting: the resource name (the `name` attribute) goes along with the source text as
// context, so the model can tell what the string is for. Off by default. The saved choice is kept when the
// provider changes; it only takes effect for a provider that accepts a prompt or instructions.
import { useSyncExternalStore } from 'react';
import { getActiveProvider } from './translatorCore';

/** How long the explanation under the switch stays visible after it is turned on (same as the batch switch). */
export { PREFETCH_HINT_MS as STRING_KEY_HINT_MS } from './prefetchSettings';

const ENABLED_KEY = 'app_send_string_key_v1';

/**
 * Providers that can take the key as context. Gemini: written into the prompt (single and batch). Lara: sent as
 * one of its documented `instructions` (single strings only, its batch request has no instructions).
 * DeepL's `context` field is meant for surrounding text, not labels, and the free engines and LibreTranslate
 * take no context at all, so none of those send the key.
 */
export const STRING_KEY_PROVIDER_TYPES: readonly string[] = ['gemini', 'lara'];
export const providerAcceptsStringKey = (type: string | undefined): boolean =>
  !!type && STRING_KEY_PROVIDER_TYPES.includes(type);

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
