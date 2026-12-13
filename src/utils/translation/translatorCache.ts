// Translation cache: stored suggestions and the key they are looked up by.
import { sanitizeDeeplOptions } from '../../shared/deeplOptions';
import { debugIgnored } from '../debug';
import { getStoredItem, removeStoredItem, isStorageInitialized, scheduleStoredWrite } from '../storage/storage';
import { SuggestionResult, activeSourceLang, getActiveProvider } from './translatorCore';
// ---------- Translation cache ----------
// Repeated strings (and re-opening a project) do not send the same request again. Keys include a hash
// of the provider key, so changing a key starts a fresh cache for that provider. Heuristic fallbacks are
// never cached, so they are retried later.
//
// The version is bumped by any change to what a cached entry looks like. A cache filled by an older
// build keeps serving its entries (nothing validates the line breaks of a cached suggestion), so an
// entry saved before a fix would keep the old, wrong output for good: a user who upgraded and pressed
// "Suggest" on the same string would still get the broken suggestion. Version 2 is the first one whose
// suggestions keep the outer line breaks of a multiline segment.
const TRANSLATION_CACHE_VERSION = 2;
const TRANSLATION_CACHE_KEY = `translation_cache_v${TRANSLATION_CACHE_VERSION}`;
const TRANSLATION_CACHE_LIMIT = 5000;
let translationCache: Map<string, SuggestionResult> | null = null;

/**
 * Older builds wrote their entries under a previous key. This build never reads them, and they can
 * be tens of kilobytes, so they are removed. It runs on first use of the cache in a session, not in
 * `clearTranslationCache` (nothing in the app calls that one).
 */
let olderTranslationCachesRemoved = false;
function removeOlderTranslationCaches(): void {
  // Before initStorage finishes, removeStoredItem cannot reach IndexedDB (no connection yet) and the
  // entries are loaded into memory afterwards. main.tsx gives up waiting after 3 s, so the first use
  // of the cache can come earlier than that: try again on the next use instead of marking it done.
  if (olderTranslationCachesRemoved || !isStorageInitialized()) return;
  olderTranslationCachesRemoved = true;
  for (let version = 1; version < TRANSLATION_CACHE_VERSION; version++) {
    try {
      removeStoredItem(`translation_cache_v${version}`);
    } catch (err) {
      debugIgnored('translator', err);
    }
  }
}

/**
 * The saved cache is read once storage is initialized. Before that (main.tsx stops waiting for
 * `initStorage` after 3 s) the in-memory store is still empty, so a read would start an empty cache
 * and the next debounced write would replace the saved entries with only this session's. Entries
 * added before the first real read are kept and win over the saved ones.
 */
let translationCacheLoaded = false;
function getTranslationCache(): Map<string, SuggestionResult> {
  removeOlderTranslationCaches();
  if (!translationCache) translationCache = new Map();
  if (!translationCacheLoaded && isStorageInitialized()) {
    try {
      const raw = getStoredItem(TRANSLATION_CACHE_KEY);
      if (raw) {
        // Merge inside the same Map instead of swapping in a new one: a caller that still holds the
        // earlier reference across an await would otherwise write into an orphaned map.
        const saved = JSON.parse(raw) as Array<[string, SuggestionResult]>;
        const live = [...translationCache.entries()];
        translationCache.clear();
        for (const [k, v] of saved) translationCache.set(k, v);
        for (const [k, v] of live) {
          translationCache.delete(k);
          translationCache.set(k, v);
        }
        while (translationCache.size > TRANSLATION_CACHE_LIMIT) {
          translationCache.delete(translationCache.keys().next().value as string);
        }
      }
    } catch (err) {
      debugIgnored('translator', err);
    }
    // Raised only after the read: a pending write's produce reads the live cache through here, so
    // the flag must not claim the load is done while the read below is still flushing that write.
    translationCacheLoaded = true;
  }
  return translationCache;
}

function hashString(value: string): string {
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h << 5) + h + value.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function cacheKeyFor(segment: string, directLang: string, pluralQuantity: string | undefined, sourceLang: string = activeSourceLang, stringKey?: string): string {
  const provider = getActiveProvider();
  const deeplOpts = provider.type === 'deepl' ? sanitizeDeeplOptions(provider.deeplOptions) : undefined;
  // DeepL options and a non-English source language only join the signature when set, so every other key stays as it was
  const providerSignature =
    `${provider.id}:${provider.type}:${hashString(provider.apiKey || '')}:${provider.folderId || ''}` +
    (deeplOpts ? `:${JSON.stringify(deeplOpts)}` : '') +
    (sourceLang !== 'en' ? `:src=${sourceLang}` : '') +
    (stringKey ? `:key=${stringKey}` : '');
  return [providerSignature, directLang, pluralQuantity || '', segment].join('\u0001');
}

export function cachedSegmentLookup(key: string): SuggestionResult | undefined {
  const cache = getTranslationCache();
  const hit = cache.get(key);
  if (hit) {
    // Move to the end so the least recently used entries are evicted first
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

export function cacheSegmentResult(key: string, result: SuggestionResult): void {
  if (result.source === 'heuristic') return;
  const cache = getTranslationCache();
  cache.delete(key);
  cache.set(key, result);
  if (cache.size > TRANSLATION_CACHE_LIMIT) {
    cache.delete(cache.keys().next().value as string);
  }
  // The write is debounced, and the load above can merge saved entries after it is scheduled:
  // serialize the cache as of flush time, not the map this call happened to hold.
  scheduleStoredWrite(TRANSLATION_CACHE_KEY, () => JSON.stringify([...getTranslationCache().entries()]), 1500);
}


/** Clears the in-memory suggestions and the saved entries. Nothing in the app calls this; tests use it to reset the cache between cases. */
export function clearTranslationCache(): void {
  translationCache = new Map();
  scheduleStoredWrite(TRANSLATION_CACHE_KEY, () => '[]', 0);
}
