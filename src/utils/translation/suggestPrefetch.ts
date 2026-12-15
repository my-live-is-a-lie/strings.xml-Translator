// When the user presses Suggest, the next plain strings are translated in ONE extra request and stored in
// the translation cache, so the next presses cost nothing. It reuses prewarmProviderBatch, so the same rules
// apply as for a bulk translate: only plain strings, glossary terms and cached strings are never sent, a
// provider or project change drops the reply, the first failed request stops, and a free engine is untouched.
import type { ResourceItem } from '../../types';
import { getPrefetchCount, getPrefetchEnabled } from './prefetchSettings';
import { cacheKeyFor, cachedSegmentLookup } from './translatorCache';
import { getActiveProvider } from './translatorCore';
import { effectiveStringKey, stringKeyRidesInBatch } from './stringKeySettings';
import { prewarmProviderBatch } from './translator';

// Strings already sent by a prefetch (keyed like the cache: provider, key, folder, target language and source language,
// so a change of any of them is a new start). A string that came back unusable is not paid for again on every press.
const attempted = new Set<string>();
let inFlight = false;

export function resetSuggestPrefetch(): void {
  attempted.clear();
  inFlight = false;
}

/**
 * `upcoming` are the sources of the strings after the current one that still need a translation, in list
 * order (the caller picks them). Sends one batch when the first of them is not stored yet; otherwise the
 * previous batch still covers the next presses.
 */
export async function prefetchUpcoming(
  upcoming: readonly string[],
  targetLang: string,
  targetLocaleName: string | undefined,
  /** The resource name of each upcoming source (same order); sent as context when that option is on. */
  names?: readonly string[]
): Promise<void> {
  if (inFlight || !getPrefetchEnabled()) return;
  const provider = getActiveProvider();
  if (provider.isBuiltIn || !provider.apiKey) return; // free engines are not batched
  const directLang = targetLang.toLowerCase();
  const baseLang = directLang.split('-')[0];
  // A string's name only matters when the key is sent with it: it joins the cache key then, as in translateSingleSegment.
  const nameOf = new Map<string, string | undefined>();
  upcoming.forEach((s, i) => {
    if (!nameOf.has(s)) nameOf.set(s, names?.[i]);
  });
  // Only Gemini carries a key per item of a batch. DeepL and Lara take it in a per-request field, so a string that
  // has a key is left to the single-string call that sends it, exactly as prewarmProviderBatch does.
  const ridesInBatch = stringKeyRidesInBatch(provider.type);
  const key = (src: string) =>
    cacheKeyFor(src, directLang, undefined, undefined, ridesInBatch ? effectiveStringKey(nameOf.get(src), src) : undefined);

  // From here on a press waits for the batch rules and the glossary, so a second press in that window must
  // not start a second prefetch: the flag goes up before the first await.
  inFlight = true;
  try {
    // The batch rules and the glossary are only needed when a prefetch is actually asked for.
    const [{ isBatchSafe }, { glossaryMatch }] = await Promise.all([import('./batchCore'), import('./translatorEngines')]);
    const plain = upcoming.filter(
      (s) =>
        isBatchSafe(s) &&
        !glossaryMatch(s, directLang, baseLang) &&
        (ridesInBatch || !effectiveStringKey(nameOf.get(s), s))
    );
    const first = plain[0];
    if (first === undefined || cachedSegmentLookup(key(first)) || attempted.has(key(first))) return;

    const chosen: string[] = [];
    for (const s of plain) {
      if (chosen.length >= getPrefetchCount()) break;
      if (cachedSegmentLookup(key(s)) || attempted.has(key(s)) || chosen.includes(s)) continue;
      chosen.push(s);
    }
    if (chosen.length < 2) return; // one string is not worth a batch (the press itself does it)
    chosen.forEach((s) => attempted.add(key(s)));
    await prewarmProviderBatch(chosen, targetLang, targetLocaleName, chosen.map((s) => nameOf.get(s)));
  } finally {
    inFlight = false;
  }
}

/**
 * The sources of the strings after `fromIndex` that still need a translation: plain "string" items that are
 * untranslated, translatable and empty (one the user already typed in is left alone). Looks at most `window`
 * items ahead, so a huge file costs nothing.
 */
export function upcomingUntranslatedSources(items: readonly ResourceItem[], fromIndex: number, window = 300): string[] {
  return upcomingUntranslated(items, fromIndex, window).sources;
}

/** Same list as upcomingUntranslatedSources, with the resource name of each string alongside. */
export function upcomingUntranslated(
  items: readonly ResourceItem[],
  fromIndex: number,
  window = 300
): { sources: string[]; names: string[] } {
  const out: string[] = [];
  const names: string[] = [];
  const end = Math.min(items.length, fromIndex + 1 + window);
  for (let i = Math.max(0, fromIndex + 1); i < end; i++) {
    const it = items[i];
    if (it.type !== 'string' || it.status !== 'untranslated' || it.translatable === false) continue;
    if (it.target && it.target.trim()) continue;
    out.push(it.source);
    names.push(it.name);
  }
  return { sources: out, names };
}
