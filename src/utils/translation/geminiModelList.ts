/**
 * The Gemini models a new install tries, in order.
 *
 * They live here, apart from the Gemini client, because the provider settings read them to show the model
 * list before any request is made: keeping them in geminiDirect would pull the whole client into the
 * startup bundle.
 *
 * The first two answer with whatever Google currently calls "flash latest", which keeps a new key working
 * when a version closes; the Flash-Lite pair answers when the first two are busy. gemini-2.5-pro and
 * gemini-2.5-flash are closed to new keys and shut down on Dec 1, 2026 (Google routes them to
 * gemini-3.8-flash and gemini-3.5-flash-lite); saved pins of them are moved by migrateRetiredGeminiModels.
 * gemini-2.5-flash-lite is not retired.
 */
export const GEMINI_MODEL_CANDIDATES = [
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
];
