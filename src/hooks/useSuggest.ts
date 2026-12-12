import { useEffect, useRef, useState } from 'react';
import { ResourceItem, SingleStringItem, PluralStringItem } from '../types';
import { emptyAddedIcuCategories, fillAddedIcuClauses, memoizeIcuRequests, prefetchAddedIcuClauses } from '../utils/qa/icuSuggest';
import { isFillableSuggestion, suggestTranslation, suggestionRejectedForIcu } from '../utils/translation/translator';
import { prefetchUpcoming } from '../utils/translation/suggestPrefetch';
import { normalizePluralsForLanguage } from '../utils/xmlParser';

// The request functions the ICU category fill uses; memoized so a prefetch and the fill share replies.
const makeIcuAsk = (targetLang: string, targetLocaleName: string) =>
  memoizeIcuRequests(
    async (body, quantity) => {
      const r = await suggestTranslation(body, targetLang, targetLocaleName, quantity);
      return isFillableSuggestion(r) ? r.text : null;
    },
    async (message) => {
      const r = await suggestTranslation(message, targetLang, targetLocaleName);
      return isFillableSuggestion(r) ? r.text : null;
    }
  );

type UpdateDraftItem = (incomingItem: ResourceItem, options?: { undoDeletesText?: boolean }) => void;

/**
 * The editor's Suggest button and the Auto Translate effect: their state (spinner, notices),
 * the abort of a run in flight, and the two request paths. The editor passes in the string it
 * shows and how to write a result into its draft; everything else stays here.
 */
export function useSuggest({
  item,
  draftItem,
  targetLang,
  targetLocaleName,
  normalizedPluralItems,
  autoTranslate,
  updateDraftItem,
  getUpcoming,
}: {
  item: ResourceItem;
  draftItem: ResourceItem;
  targetLang: string;
  targetLocaleName: string;
  normalizedPluralItems: PluralStringItem['items'];
  autoTranslate: boolean;
  updateDraftItem: UpdateDraftItem;
  /** The sources of the next strings that still need a translation (see suggestPrefetch). */
  getUpcoming?: () => { sources: string[]; names: string[] };
}) {
  // Suggestion loading state
  const [isSuggesting, setIsSuggesting] = useState(false);
  // The Suggest run in flight. Aborted when another suggestion starts or the user moves to
  // another string, so a late reply can never be filled into the new string's box.
  const suggestAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      suggestAbortRef.current?.abort();
    };
  }, [item.id]);

  // Set when a suggestion was discarded because it would have damaged an ICU block.
  const [icuRejected, setIcuRejected] = useState(false);
  // The suggest run came back with nothing fillable and no ICU rejection to explain it (e.g.
  // every engine echoed a brand name back unchanged). Shown instead of silent inaction.
  const [noSuggestion, setNoSuggestion] = useState(false);
  // Plural categories a suggestion could not fill (the engine did not answer for them): shown as a warning
  const [icuUnfilled, setIcuUnfilled] = useState<string[]>([]);
  // Moving to another string clears the previous string's suggestion notices (reset during render,
  // keyed by the string id, so the old notice never paints on the new string).
  const [noticesForId, setNoticesForId] = useState(item.id);
  if (noticesForId !== item.id) {
    setNoticesForId(item.id);
    setIcuRejected(false);
    setNoSuggestion(false);
    setIcuUnfilled([]);
  }

  // Suggest translation (اقترح) — immediately fills the input box (draft) and allows Undo button to delete suggested text
  const handleSuggest = async () => {
    suggestAbortRef.current?.abort();
    const suggestAbort = new AbortController();
    suggestAbortRef.current = suggestAbort;
    setIsSuggesting(true);
    setIcuUnfilled([]);
    setNoSuggestion(false);

    try {
      if (draftItem.type === 'string') {
        const icuAsk = makeIcuAsk(targetLang, targetLocaleName);
        // The added categories only depend on the source: ask for them while the main request runs
        void prefetchAddedIcuClauses(draftItem.source, targetLang, icuAsk.body, icuAsk.message);
        const res = await suggestTranslation(draftItem.source, targetLang, targetLocaleName, undefined, suggestAbort.signal, draftItem.name);
        if (suggestAbort.signal.aborted) return;
        const rejected = suggestionRejectedForIcu(res);
        setIcuRejected(rejected);
        setNoSuggestion(!rejected && !isFillableSuggestion(res));
        // A rejected suggestion hands back the unchanged source text; filling it would
        // show English as "translated", so leave the box and the status untouched.
        if (isFillableSuggestion(res)) {
          // The press worked: translate the next plain strings in one extra request, so the next presses are free.
          if (getUpcoming) {
            const up = getUpcoming();
            void prefetchUpcoming(up.sources, targetLang, targetLocaleName, up.names).catch(() => {});
          }
          // The suggestion only has the source's clauses: also fill the plural categories the target language adds
          const filledText = await fillAddedIcuClauses(
            draftItem.source,
            res.text,
            targetLang,
            icuAsk.body,
            icuAsk.message
          );
          if (suggestAbort.signal.aborted) return;
          setIcuUnfilled(emptyAddedIcuCategories(draftItem.source, filledText, targetLang));
          const isNowEmpty = !filledText.trim();
          const updated: SingleStringItem = {
            ...draftItem,
            target: filledText,
            status: isNowEmpty ? 'untranslated' : 'translated',
            translationSource: isNowEmpty ? undefined : 'ai',
            translationEngine: isNowEmpty ? undefined : res.source,
          };
          updateDraftItem(updated, { undoDeletesText: true });
        }
      } else if (draftItem.type === 'plural') {
        const results = await Promise.all(
          normalizedPluralItems.map(async (pi) => ({
            pi,
            res: await suggestTranslation(pi.source, targetLang, targetLocaleName, pi.quantity, suggestAbort.signal, draftItem.name),
          }))
        );
        if (suggestAbort.signal.aborted) return;
        // Any rejected quantity is worth reporting: the others may have filled, so
        // without this the alert would stay silent while one form kept the source text.
        const rejected = results.some(({ res }) => suggestionRejectedForIcu(res));
        setIcuRejected(rejected);
        const anyFilled = results.some(({ res }) => isFillableSuggestion(res));
        setNoSuggestion(!rejected && !anyFilled);
        const updated = results.map(({ pi, res }) => ({
          ...pi,
          target: isFillableSuggestion(res) ? res.text : pi.target,
        }));
        updateDraftItem(
          {
            ...draftItem,
            items: updated,
            status: anyFilled ? 'translated' : draftItem.status,
            translationSource: anyFilled ? 'ai' : draftItem.translationSource,
          },
          { undoDeletesText: true }
        );
      } else if (draftItem.type === 'array') {
        const results = await Promise.all(
          draftItem.items.map(async (ai) => ({
            ai,
            res: await suggestTranslation(ai.source, targetLang, targetLocaleName, undefined, suggestAbort.signal, `${draftItem.name}[${ai.index}]`),
          }))
        );
        if (suggestAbort.signal.aborted) return;
        const rejectedArr = results.some(({ res }) => suggestionRejectedForIcu(res));
        setIcuRejected(rejectedArr);
        const anyFilled = results.some(({ res }) => isFillableSuggestion(res));
        setNoSuggestion(!rejectedArr && !anyFilled);
        const updated = results.map(({ ai, res }) => ({
          ...ai,
          target: isFillableSuggestion(res) ? res.text : ai.target,
        }));
        updateDraftItem(
          {
            ...draftItem,
            items: updated,
            status: anyFilled ? 'translated' : draftItem.status,
            translationSource: anyFilled ? 'ai' : draftItem.translationSource,
          },
          { undoDeletesText: true }
        );
      }
    } catch (err) {
      // An abort (new suggestion, or moving to another string) is not an error.
      if (!suggestAbort.signal.aborted) console.error('Translation error:', err);
    } finally {
      // Only the latest run owns the spinner: an aborted run must not hide a newer one.
      if (suggestAbortRef.current === suggestAbort) {
        suggestAbortRef.current = null;
        setIsSuggesting(false);
      }
    }
  };

  // Auto-translate untranslated strings into the editor input box when Auto Translate toggle is active
  const autoTranslatedItemKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!autoTranslate) {
      autoTranslatedItemKeyRef.current = null;
      return;
    }

    if (item.status !== 'untranslated' || item.translatable === false) {
      return;
    }

    const itemKey = `${targetLang}:${item.id}`;
    if (autoTranslatedItemKeyRef.current === itemKey) {
      return;
    }

    let cancelled = false;
    let completed = false;
    // Set once the run has finished; a run that was cancelled before then still owes the spinner a reset.
    let settled = false;
    const autoAbort = new AbortController();
    autoTranslatedItemKeyRef.current = itemKey;

    const runAutoTranslate = async () => {
      setIsSuggesting(true);
      try {
        if (item.type === 'string') {
          const icuAsk = makeIcuAsk(targetLang, targetLocaleName);
          void prefetchAddedIcuClauses(item.source, targetLang, icuAsk.body, icuAsk.message);
          const res = await suggestTranslation(item.source, targetLang, targetLocaleName, undefined, autoAbort.signal, item.name);
          if (cancelled) return;
          // A `heuristic` result means no engine produced anything usable and the source came
          // back untouched: filling the box and marking it translated would hide the string
          // from the "Untranslated" filter with English text in a translated file. The
          // rejection flag only covers ICU damage, so the fill guard is the same
          // isFillableSuggestion() check the manual Suggest path uses.
          setIcuRejected(suggestionRejectedForIcu(res));
          if (isFillableSuggestion(res) && res.text.trim()) {
            const filledText = await fillAddedIcuClauses(
              item.source,
              res.text,
              targetLang,
              icuAsk.body,
              icuAsk.message
            );
            if (cancelled) return;
            setIcuUnfilled(emptyAddedIcuCategories(item.source, filledText, targetLang));
            const updated: SingleStringItem = {
              ...item,
              target: filledText,
              status: 'translated',
              translationSource: 'ai',
              translationEngine: res.source,
            };
            completed = true;
            updateDraftItem(updated, { undoDeletesText: true });
          }
        } else if (item.type === 'plural') {
          const basePlurals = (
            normalizePluralsForLanguage([item], targetLang)[0] as PluralStringItem
          ).items;
          const results = await Promise.all(
            basePlurals.map(async (pi) => ({
              pi,
              res: await suggestTranslation(
                pi.source,
                targetLang,
                targetLocaleName,
                pi.quantity,
                autoAbort.signal,
                item.name
              ),
            }))
          );
          if (cancelled) return;
          setIcuRejected(results.some(({ res }) => suggestionRejectedForIcu(res)));
          // Fill per quantity, like the manual Suggest path: a rejected quantity keeps its
          // original target instead of discarding the quantities that did translate.
          const anyFilled = results.some(({ res }) => isFillableSuggestion(res));
          if (anyFilled) {
            completed = true;
            updateDraftItem(
              {
                ...item,
                items: results.map(({ pi, res }) => ({
                  ...pi,
                  target: isFillableSuggestion(res) ? res.text : pi.target,
                })),
                status: 'translated',
                translationSource: 'ai',
              },
              { undoDeletesText: true }
            );
          }
        } else if (item.type === 'array') {
          const results = await Promise.all(
            item.items.map(async (ai) => ({
              ai,
              res: await suggestTranslation(ai.source, targetLang, targetLocaleName, undefined, autoAbort.signal, `${item.name}[${ai.index}]`),
            }))
          );
          if (cancelled) return;
          setIcuRejected(results.some(({ res }) => suggestionRejectedForIcu(res)));
          const anyFilled = results.some(({ res }) => isFillableSuggestion(res));
          if (anyFilled) {
            completed = true;
            updateDraftItem(
              {
                ...item,
                items: results.map(({ ai, res }) => ({
                  ...ai,
                  target: isFillableSuggestion(res) ? res.text : ai.target,
                })),
                status: 'translated',
                translationSource: 'ai',
              },
              { undoDeletesText: true }
            );
          }
        }
      } catch (err) {
        if (!cancelled) console.error('Auto-translation error:', err);
      } finally {
        settled = true;
        if (!cancelled) {
          setIsSuggesting(false);
        }
      }
    };

    runAutoTranslate();

    return () => {
      cancelled = true;
      autoAbort.abort();
      // The cancelled run's own `finally` skips the spinner, and the effect that replaces it may not
      // start a run (a translated string, Auto Translate switched off): stop the spinner here, unless a
      // manual Suggest is still running and owns it. A replacement run sets it again in the same commit.
      if (!settled && !suggestAbortRef.current) setIsSuggesting(false);
      if (!completed && autoTranslatedItemKeyRef.current === itemKey) {
        autoTranslatedItemKeyRef.current = null;
      }
    };
  }, [autoTranslate, item, targetLang, targetLocaleName, updateDraftItem]);

  return { isSuggesting, noSuggestion, icuRejected, icuUnfilled, handleSuggest };
}
