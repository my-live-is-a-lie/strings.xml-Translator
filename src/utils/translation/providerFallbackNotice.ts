/**
 * One note for the session: the selected provider did not answer this text, so the text was sent to
 * the free engines. A provider with a key is the user's choice, so a silent hand-off to Google or
 * MyMemory is worth saying out loud once. The note names every engine that actually received the
 * text, not only the one whose answer won: the fallbacks run in parallel, so both get the words.
 * Nothing is shown per string: the first hand-off sets the note, and the user dismisses it.
 */
export type FallbackEngine = 'google' | 'mymemory';

/** Whether an engine is one of the free engines a provider can hand the text to. */
export const isFallbackEngine = (engine: string): engine is FallbackEngine =>
  engine === 'google' || engine === 'mymemory';

export type ProviderFallbackNotice = {
  /** The provider the user selected, by its card name */
  providerName: string;
  /** Every engine that received this text, in the order they were called */
  engines: FallbackEngine[];
  /**
   * Why the provider did not answer. `no-server` is its own case: this build has no translation server, so the
   * provider could not even be asked. The text then goes to the free engines like any other fallback.
   */
  reason?: 'no-server';
};

const sameEngines = (a: FallbackEngine[], b: FallbackEngine[]) =>
  a.length === b.length && a.every((engine, i) => engine === b[i]);

let notice: ProviderFallbackNotice | null = null;
let dismissed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** The queued fallbacks that actually sent the text in this run, in the order they were queued. */
export function firedFallbackEngines(
  queued: FallbackEngine[],
  fired: ReadonlySet<FallbackEngine>
): FallbackEngine[] {
  return queued.filter((engine) => fired.has(engine));
}

/** Records which engines received the text instead of the selected provider. One note per session. */
export function reportProviderFallback(providerName: string, engines: FallbackEngine[]): void {
  if (dismissed || engines.length === 0) return;
  // The reason the provider never answered is the more useful note: the engines that took the text are a
  // consequence of it, and they change from string to string.
  if (notice?.reason === 'no-server' && notice.providerName === providerName) return;
  if (notice && notice.providerName === providerName && sameEngines(notice.engines, engines)) return;
  notice = { providerName, engines: [...engines] };
  emit();
}

/** Records that the chosen provider could not run here because the build has no translation server. */
export function reportProviderUnavailable(providerName: string): void {
  if (dismissed) return;
  if (notice && notice.reason === 'no-server' && notice.providerName === providerName) return;
  notice = { providerName, engines: [], reason: 'no-server' };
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
