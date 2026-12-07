/**
 * One note for the session: the selected provider did not answer this text and a free engine did.
 * A provider with a key is the user's choice, so a silent answer from Google or MyMemory is worth
 * saying out loud once. Nothing is shown per string: the first answer sets the note, and the user
 * dismisses it (or the session ends).
 */
export type FallbackEngine = 'google' | 'mymemory';

export type ProviderFallbackNotice = {
  /** The provider the user selected, by its card name */
  providerName: string;
  /** The engine that actually answered */
  engine: FallbackEngine;
  at: number;
};

let notice: ProviderFallbackNotice | null = null;
let dismissed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** Records that `engine` answered instead of the selected provider. One note per session. */
export function reportProviderFallback(providerName: string, engine: FallbackEngine): void {
  if (dismissed) return;
  if (notice && notice.providerName === providerName && notice.engine === engine) return;
  notice = { providerName, engine, at: Date.now() };
  emit();
}

export function dismissProviderFallback(): void {
  dismissed = true;
  notice = null;
  emit();
}

export function getProviderFallbackNotice(): ProviderFallbackNotice | null {
  return notice;
}

export function subscribeProviderFallback(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test/reset helper: forget the session's note and its dismissal. */
export function resetProviderFallbackNotice(): void {
  notice = null;
  dismissed = false;
  emit();
}
