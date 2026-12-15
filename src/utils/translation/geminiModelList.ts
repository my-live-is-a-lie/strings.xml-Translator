/**
 * The Gemini models a new install tries, in order.
 *
 * They live here, apart from the Gemini client, because the provider settings read them to show the model
 * list before any request is made: keeping them in geminiDirect would pull the whole client into the
 * startup bundle.
 */
export const GEMINI_MODEL_CANDIDATES = [
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
];
