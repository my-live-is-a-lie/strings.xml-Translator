import React, { useMemo } from 'react';
import { Info } from 'lucide-react';
import { ResourceItem, PluralStringItem } from '../types';
import { DiffSegment, diffWords } from '../utils/xml/textDiff';
import { useT } from '../i18n/i18n';

function Segments({ segs }: { segs: DiffSegment[] }) {
  return (
    <>
      {segs.map((s, i) =>
        s.kind === 'same' ? (
          <span key={i}>{s.text}</span>
        ) : s.kind === 'add' ? (
          <mark key={i} className="bg-emerald-200/80 text-emerald-950 dark:bg-emerald-500/25 dark:text-emerald-100 rounded px-0.5">
            {s.text}
          </mark>
        ) : (
          <del key={i} className="bg-rose-200/80 text-rose-950 dark:bg-rose-500/25 dark:text-rose-100 rounded px-0.5 decoration-rose-500/70">
            {s.text}
          </del>
        )
      )}
    </>
  );
}

function currentSource(item: ResourceItem, key: string): string {
  if (item.type === 'string') return item.source;
  if (item.type === 'plural') return item.items.find((q) => q.quantity === key)?.source ?? '';
  return item.items.find((e) => String(e.index) === key)?.source ?? '';
}

/** Weblate-style view of how the source text changed: removed words in red, added words in green. */
export const SourceChangeDiff: React.FC<{ item: ResourceItem; isAr: boolean }> = ({ item }) => {
  const { t } = useT();
  const entries = Object.entries(item.previousSources ?? {});
  if (entries.length === 0) return null;
  return (
    <div
      data-source-diff
      className="rounded-lg border border-amber-300/60 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/5 px-3 py-2 space-y-2 text-xs"
    >
      <p data-i18n className="font-semibold text-amber-800 dark:text-amber-300">
        {t('the_source_text_changed_since')}
      </p>
      {entries.map(([key, previous]) => {
        const { old, next } = diffWords(previous, currentSource(item, key));
        return (
          <div key={key} className="space-y-1">
            {key !== '' && <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">{key}</p>}
            <p dir="auto" className="leading-relaxed break-words text-slate-700 dark:text-slate-200">
              <span data-i18n className="font-semibold text-slate-500 dark:text-slate-400 me-1.5">{t('before')}</span>
              <Segments segs={old} />
            </p>
            <p dir="auto" className="leading-relaxed break-words text-slate-700 dark:text-slate-200">
              <span data-i18n className="font-semibold text-slate-500 dark:text-slate-400 me-1.5">{t('after')}</span>
              <Segments segs={next} />
            </p>
          </div>
        );
      })}
    </div>
  );
};

/** Small badge for the list, table and editor header. */
export const SourceChangeBadge: React.FC<{ item: ResourceItem; isAr: boolean }> = ({ item }) => {
  const { t } = useT();
  if (!item.sourceChange) return null;
  const added = item.sourceChange === 'added';
  return (
    <span
      data-source-change={item.sourceChange}
      className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold border shrink-0 ms-1 ${
        added
          ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30'
          : 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30'
      }`}
    >
      {added ? (t('new')) : t('updated')}
    </span>
  );
};

/**
 * The editor's meta row under the translation fields: live character counts
 * (source • translation) and the "needs editing" flag. The flag rides on the same
 * needs_review status the source-update flags use, so both kinds appear together in
 * the shared review filter; a save keeps the checked flag, while any text edit
 * clears it (see the editor's change handlers). Plurals and arrays sum all forms/items.
 */
export const EditorReviewRow: React.FC<{
  item: ResourceItem;
  pluralItems: PluralStringItem['items'];
  onUpdate: (item: ResourceItem) => void;
}> = ({ item, pluralItems, onUpdate }) => {
  const { t } = useT();
  const { sourceCharCount, targetCharCount, anyFilled } = useMemo(() => {
    if (item.type === 'string') {
      return {
        sourceCharCount: item.source.length,
        targetCharCount: item.target.length,
        anyFilled: item.target.trim() !== '',
      };
    }
    const fields = item.type === 'plural' ? pluralItems : item.items;
    return {
      sourceCharCount: fields.reduce((n, f) => n + f.source.length, 0),
      targetCharCount: fields.reduce((n, f) => n + f.target.length, 0),
      anyFilled: fields.some((f) => f.target.trim() !== ''),
    };
  }, [item, pluralItems]);
  const setFlag = (checked: boolean) =>
    onUpdate({ ...item, status: checked ? 'needs_review' : anyFilled ? 'translated' : 'untranslated' });
  return (
    <div dir="ltr" className="flex items-center justify-between gap-2 pt-0.5">
      <span
        className="inline-flex items-center rounded-md bg-slate-100 dark:bg-[#171D27] border border-slate-200/80 dark:border-transparent px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 select-none"
        title={t('char_counts_hint')}
      >
        {sourceCharCount} • {targetCharCount}
      </span>
      <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-medium text-slate-600 dark:text-slate-300">
        <span title={t('needs_editing_hint')} className="inline-flex items-center" onClick={(e) => e.preventDefault()}>
          <Info className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
        </span>
        <span>{t('needs_editing')}</span>
        <input
          type="checkbox"
          checked={item.status === 'needs_review'}
          onChange={(e) => setFlag(e.target.checked)}
          className="w-4 h-4 rounded accent-[var(--accent-primary)] cursor-pointer"
        />
      </label>
    </div>
  );
};
