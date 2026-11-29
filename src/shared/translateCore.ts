// Code shared by the browser and the Express server: prompt, fetch with timeout, Google GTX helper,
// metadata cleanup and comparison helpers. Keep this file free of browser-only and Node-only APIs.

export const SYSTEM_INSTRUCTION = `You are an expert Android strings.xml localization engine.
Follow these strict rules for every translation:
1. Return ONLY the final translated string text. Do NOT include any metadata labels, prefixes, explanations, notes, or bracketed tags such as "[ترجمة المصطلح: ...]", "[ترجمة: ...]", "[Translation: ...]", or markdown code fences.
2. Strictly preserve all original formatting and Android syntax tokens in their exact form:
   - Printf format specifiers (e.g., %s, %d, %1$s, %2$d, %1$.1f, %%)
   - Escape sequences (e.g., \\n, \\\\n, \\t, \\', \\")
   - Inline HTML/XML tags (e.g., <b>, </b>, <i>, <u>, <xliff:g>)
   - Resource references (e.g., @string/..., @plurals/...) and simple ICU placeholders (e.g., {0}, {count})
3. For ICU MessageFormat blocks, preserve the ENTIRE structure and translate ONLY the human-readable text inside each clause:
   - Keep the variable name, the format type (plural, select, selectordinal, number, date, time) and every structure token unchanged: never translate plural, select, selectordinal, offset:, the category names (zero, one, two, few, many, other), an explicit =0/=1 selector, or the # that ICU replaces with the formatted number inside a plural/selectordinal clause.
   - Every clause keyword must be followed by its own { } body, and the message stays a single line: {gender, select, male {He} other {They}} is valid, {gender, select, male He other They} is not. Never leave a clause keyword followed by bare text.
   - Keep every clause, including the mandatory other clause; do not remove, merge or reorder clauses, and never change a variable's format type (e.g., {amount, number} must stay number, never become date).
   - For plural and selectordinal blocks, adapt the category set to the target language: Arabic needs zero, one, two, few, many and other, while Japanese needs only other — adding a category the target language requires is allowed and expected (copy the nearest existing form as a placeholder if you must). Never remove other, never change an offset: value or an explicit =0/=1 selector, and never add, remove or change select keys.
   - A quoted literal '...' is text, and its quote marks are part of the ICU syntax: keep every ' exactly as it appears and translate only the words inside the quotes (''Hello!'' keeps both quotes and only "Hello!" is translated; '{count} new' keeps both quotes and translates "new"). If what is inside the quotes is itself syntax, keep it unchanged (e.g., '{username}' must stay '{username}').
   - Example: {count, plural, one {# message} other {# messages}} — translate only "message" and "messages"; keep the braces, {count, plural, one, other and # exactly as they are.
   - Example: {gender, select, male {He} female {She} other {They}} — translate only He, She and They.
   - Never wrap the whole message in quotes, brackets or a code fence, and never add or drop spaces around the braces.
4. Use natural, concise mobile UI terminology appropriate for Android applications (for example, translate "Install" to "تثبيت" in Arabic).
5. Preserve leading or trailing whitespace and outer quotes only if they exist in the source string.`;

/**
 * The short instructions for a PLAIN string (no format tokens, markup, quotes, line breaks, ICU or plural
 * form). The full SYSTEM_INSTRUCTION is mostly rules about syntax such a string does not have, and it is
 * sent with every request. Anything that fails the reply check on this profile is asked again with the
 * full one, so a plain string never ends up worse than before.
 */
export const SHORT_INSTRUCTION = `You translate Android app UI strings. Return ONLY the translated text: no labels, notes, quotes, brackets or code fences. Use natural, concise mobile UI wording (for example, "Install" becomes "تثبيت" in Arabic). Keep leading or trailing whitespace only if the source has it.`;

/** fetch() with a hard timeout so a slow provider can never freeze a translation.
 *  An optional caller signal (e.g. a Cancel button) is combined with the timeout. */
export function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10000,
  signal?: AbortSignal
): Promise<Response> {
  // AbortSignal.any is unavailable in some WebViews and test environments; combine by hand then.
  let cleanup = () => {};
  const combined = signal
    ? typeof AbortSignal.any === 'function'
      ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
      : (() => {
          const controller = new AbortController();
          const sources = [AbortSignal.timeout(timeoutMs), signal];
          cleanup = () => {
            for (const s of sources) s.removeEventListener('abort', onAbort);
          };
          function onAbort() {
            // Whichever fires first wins; the other listener is dropped so nothing stays attached.
            cleanup();
            controller.abort();
          }
          for (const s of sources) {
            if (s.aborted) {
              onAbort();
              break;
            }
            s.addEventListener('abort', onAbort, { once: true });
          }
          return controller.signal;
        })()
    : AbortSignal.timeout(timeoutMs);
  // Also drop them when the fetch settles without any abort, so a long-lived caller signal
  // does not collect one listener per request.
  return fetch(url, { ...init, signal: combined }).finally(cleanup);
}

/** The OpenAI model every OpenAI request uses (single strings and batches, server and app). */
export const OPENAI_MODEL = 'gpt-4o-mini';

/** The chat request body for ONE string, shared by the server and the app's direct OpenAI call. */
export function openAiSingleRequestBody(
  sourceText: string,
  sourceLangLabel: string,
  targetLang: string,
  targetLocaleName?: string,
  pluralQuantity?: string
): { model: string; temperature: number; messages: Array<{ role: string; content: string }> } {
  const langLabel = targetLocaleName ? `${targetLocaleName} (${targetLang})` : targetLang;
  const pluralContext = pluralQuantity ? ` (CLDR plural form: ${pluralQuantity})` : '';
  return {
    model: OPENAI_MODEL,
    temperature: 0.1,
    messages: [
      { role: 'system', content: SYSTEM_INSTRUCTION },
      {
        role: 'user',
        content: `Translate the following Android strings.xml value from ${sourceLangLabel} to ${langLabel}${pluralContext}. Return ONLY the translated text:\n${sourceText}`,
      },
    ],
  };
}

/** Maps an HTTP status from a provider to a message the user can act on (Arabic first). */
export function providerHttpError(providerName: string, status: number): Error {
  if (status === 401 || status === 403) {
    return new Error(
      `${providerName}: المفتاح غير صالح أو لا يملك الصلاحية المطلوبة / Invalid key or missing permission (HTTP ${status})`
    );
  }
  if (status === 429) {
    return new Error(`${providerName}: تجاوزت حد الطلبات، حاول لاحقاً / Rate limit reached, try again later (HTTP 429)`);
  }
  return new Error(`${providerName}: فشل الطلب / Request failed (HTTP ${status})`);
}

export function stripMetadataWrappers(text: string, sourceText: string): string {
  let cleaned = text.trim();

  // Strip common metadata labels like [ترجمة المصطلح: ...] or [Translation: ...]
  const metadataRegex = /^\[?\s*(?:ترجمة المصطلح|ترجمة النص|ترجمة|Translation|Translated text)\s*[:：-]\s*(.*?)\s*\]?$/i;
  const match = cleaned.match(metadataRegex);
  if (match && match[1]) {
    cleaned = match[1].trim();
  }

  // Strip accidental markdown code fences
  if (cleaned.startsWith('```') && cleaned.endsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  // If the AI wrapped the whole output in [...] when the source was not wrapped in [...]
  if (
    cleaned.startsWith('[') &&
    cleaned.endsWith(']') &&
    !sourceText.trim().startsWith('[') &&
    !sourceText.trim().endsWith(']')
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  return cleaned;
}

export function normalizeForComparison(str: string): string {
  return str
    .trim()
    .toLowerCase()
    // Remove Arabic diacritics (tashkeel) and tatweel
    .replace(/[ً-ٰٟـ]/g, '')
    // Normalize Arabic Alef variants
    .replace(/[أإآٱ]/g, 'ا')
    // Normalize Taa Marbuta to Haa
    .replace(/ة/g, 'ه')
    // Normalize Alef Maksura to Yaa
    .replace(/ى/g, 'ي')
    // Remove punctuation
    .replace(/[.,!?;:؟،"«»'()[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Google's public GTX endpoint. It is unofficial and undocumented: it may stop working at any time. */
export function googleGtxLanguage(targetLang: string): string {
  const lower = targetLang.toLowerCase();
  if (lower === 'zh-rcn') return 'zh-CN';
  if (lower === 'zh-rtw') return 'zh-TW';
  if (lower === 'pt-rbr') return 'pt-BR';
  return lower.split('-')[0];
}

/** Returns the raw translated text from Google GTX (concatenated chunks). Throws on failure. */
export async function fetchGoogleGtxRaw(
  text: string,
  targetLang: string,
  timeoutMs = 5000,
  signal?: AbortSignal,
  sourceLang = 'en'
): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(
    googleGtxLanguage(targetLang)
  )}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(url, {}, timeoutMs, signal);
  if (!res.ok) {
    throw new Error(`Google Translate HTTP ${res.status}`);
  }
  const data: unknown = await res.json();
  if (Array.isArray(data) && Array.isArray(data[0])) {
    return (data[0] as unknown[])
      .map((chunk) => (Array.isArray(chunk) && typeof chunk[0] === 'string' ? chunk[0] : ''))
      .join('');
  }
  throw new Error('Invalid Google Translate response');
}
