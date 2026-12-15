/**
 * The small part of the engine layer that the interface reads without translating anything: the label of
 * the engine behind a suggestion, and whether the free Google engine has been failing.
 *
 * It lives apart from translatorEngines so a component that only shows a label (a row in the strings
 * list, the providers panel's warning) does not pull the whole engine stack into the startup bundle.
 */

const ENGINE_LABELS: Record<string, string> = {
  google: 'Google',
  gemini: 'Gemini API',
  mymemory: 'MyMemory',
  lara: 'Lara Translate',
  deepl: 'DeepL API',
  libretranslate: 'LibreTranslate',
  glossary: 'Glossary',
  heuristic: 'Heuristic',
};

/** Human-readable name of the engine that produced a suggestion. */
export function engineLabel(engine: string | undefined): string {
  if (!engine) return '';
  return ENGINE_LABELS[engine] ?? engine;
}

// The free Google engine uses an unofficial endpoint that can stop working without notice. After a few
// failed requests in a row the UI is told so it can suggest an official or self-hosted provider.
// A reply that arrives but is rejected for its content does not count: the engine answered.
const GTX_FAILURE_THRESHOLD = 3;
let gtxConsecutiveFailures = 0;
// The warning describes the engine NOW, not the last time it was used. Nothing calls GTX while the
// user works with another provider (it is only a fallback), so without an expiry the warning could
// stay on for the whole session after the engine recovered or was never needed again.
const GTX_UNAVAILABLE_WINDOW_MS = 10 * 60 * 1000;
let gtxLastFailureAt = 0;

export const GTX_STATUS_EVENT = 'gtx-status-change';

/** Records one GTX call: `answered` is false only when the request itself failed. */
export function noteGtxResult(answered: boolean): void {
  const wasUnavailable = gtxLooksUnavailable();
  if (answered) {
    gtxConsecutiveFailures = 0;
  } else {
    // A streak that ended long ago does not count: the next failure starts a new one.
    if (Date.now() - gtxLastFailureAt >= GTX_UNAVAILABLE_WINDOW_MS) gtxConsecutiveFailures = 0;
    gtxConsecutiveFailures += 1;
    gtxLastFailureAt = Date.now();
  }
  const isUnavailable = gtxLooksUnavailable();
  if (wasUnavailable !== isUnavailable && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(GTX_STATUS_EVENT));
  }
}

export function gtxLooksUnavailable(): boolean {
  return (
    gtxConsecutiveFailures >= GTX_FAILURE_THRESHOLD &&
    Date.now() - gtxLastFailureAt < GTX_UNAVAILABLE_WINDOW_MS
  );
}
