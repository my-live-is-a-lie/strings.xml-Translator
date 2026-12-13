// "Send the string key" setting: the resource name (the `name` attribute) goes along with the source text as
// context, so the model can tell what the string is for. Off by default. The saved choice is kept when the
// provider changes; it only takes effect for a provider that accepts context (see src/shared/stringKey.ts).
import { useSyncExternalStore } from 'react';
import {
  cleanStringKey,
  providerAcceptsStringKey,
  stringKeyFitsText,
  stringKeyRidesInBatch,
} from '../../shared/stringKey';
import { getActiveProvider } from './translatorCore';

// The pure helpers are shared with the server; they are re-exported here for the browser code.
export {
  STRING_KEY_MAX_LABEL_COLUMNS,
  STRING_KEY_MAX_LABEL_WORDS,
  STRING_KEY_PROVIDER_TYPES,
  cleanStringKey,
  providerAcceptsStringKey,
  displayColumns,
  stringKeyFitsText,
  stringKeyRidesInBatch,
  stringKeyTransport,
} from '../../shared/stringKey';
export type { StringKeyTransport } from '../../shared/stringKey';

/** How long the explanation under the switch stays visible after it is turned on (same as the batch switch). */
export { PREFETCH_HINT_MS as STRING_KEY_HINT_MS } from './prefetchSettings';

const ENABLED_KEY = 'app_send_string_key_v1';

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

/**
 * The key to send with a request: set only when the option is on, the active provider accepts it and the name
 * is a normal resource name. Everything downstream (cache key, prompt) uses this one answer.
 */
export function effectiveStringKey(name: string | undefined, text: string): string | undefined {
  if (!name || !getStringKeyEnabled()) return undefined;
  const type = getActiveProvider().type;
  if (!providerAcceptsStringKey(type)) return undefined;
  // Gemini carries a key per item of a batch, so every string can have one. DeepL and Lara carry it per request, so
  // it only pays off on the short labels where the text alone is ambiguous. `text` is required: a caller that
  // forgets it would silently skip the length rule and cache under a different key than the other call sites.
  if (!stringKeyRidesInBatch(type) && !stringKeyFitsText(text)) return undefined;
  return cleanStringKey(name);
}
