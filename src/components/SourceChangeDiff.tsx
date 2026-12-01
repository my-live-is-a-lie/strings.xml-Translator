import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { Check } from 'lucide-react';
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
 * (translation/source, e.g. 0/8, no limit) and the "needs editing" flag. The flag rides on the same
 * needs_review status the source-update flags use, so both kinds appear together in
 * the shared review filter; a save keeps the checked flag, while any text edit
 * clears it (see the editor's change handlers). Plurals and arrays sum all forms/items.
 */
export const EditorReviewRow: React.FC<{
  item: ResourceItem;
  pluralItems: PluralStringItem['items'];
  onUpdate: (item: ResourceItem) => void;
  onFlagSet?: () => void;
  onFlagUnset?: () => void;
}> = ({ item, pluralItems, onUpdate, onFlagSet, onFlagUnset }) => {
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
  const setFlag = (checked: boolean) => {
    // Both directions commit at once through the handlers (silently survive
    // navigation); without them the change stays a draft until a save.
    if (checked && onFlagSet) {
      onFlagSet();
      return;
    }
    if (!checked && onFlagUnset) {
      onFlagUnset();
      return;
    }
    onUpdate({ ...item, status: checked ? 'needs_review' : anyFilled ? 'translated' : 'untranslated' });
  };
  // Chip construction mirrors Weblate's counter badge (hosted.weblate.org
  // span.badge.length): inline-block, bold, line-height 1, small symmetric
  // padding, radius 4px, 12px digits (source values). Fonts place glyph ink differently inside the line box (Roboto vs
  // Android fallbacks vs desktop fonts) and measureText's actualBoundingBox uses
  // font-wide extents, not the string's true ink, so centering is measured at runtime:
  // the exact string is painted on an offscreen canvas at 4x in the exact computed font
  // and its pixels are scanned for the true ink bounds, while a zero-size inline-block
  // strut in the DOM marks the text baseline inside the line box. The transform moves
  // the ink box to the geometric center of the pill. Re-runs whenever counts change.
  const chipLineRef = useRef<HTMLSpanElement>(null);
  const chipTextRef = useRef<HTMLSpanElement>(null);
  const chipStrutRef = useRef<HTMLSpanElement>(null);
  const chipText = `${targetCharCount}/${sourceCharCount}`;
  useLayoutEffect(() => {
    const center = () => {
      const line = chipLineRef.current;
      const textEl = chipTextRef.current;
      const strut = chipStrutRef.current;
      if (!line || !textEl || !strut) return;
      const cs = getComputedStyle(textEl);
      const fsPx = parseFloat(cs.fontSize);
      if (!fsPx) return;
      const S = 4;
      const scaled = fsPx * S;
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(scaled * 4);
      canvas.height = Math.ceil(scaled * 3);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${scaled}px ${cs.fontFamily}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#fff';
      const bx = scaled;
      const by = Math.floor(canvas.height / 2);
      ctx.fillText(chipText, bx, by);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          if (data[(y * canvas.width + x) * 4 + 3] > 100) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return;
      const lineRect = line.getBoundingClientRect();
      const baseline = strut.getBoundingClientRect().bottom;
      const inkH = (maxY - minY + 1) / S;
      const inkTop = (baseline - lineRect.top) - (by - minY) / S;
      const dy = (lineRect.height - inkH) / 2 - inkTop;
      const advance = textEl.getBoundingClientRect().width;
      const dx = advance / 2 - ((minX - bx) / S + (maxX + 1 - bx) / S) / 2;
      textEl.style.transform = `translate(${dx.toFixed(3)}px, ${dy.toFixed(3)}px)`;
    };
    center();
    // If a font finishes loading after mount, re-center with the final font's metrics.
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) center(); });
    return () => { cancelled = true; };
  }, [chipText]);
  return (
    <div dir="ltr" className="flex items-center justify-end gap-2 pt-1">
      <span
        className="inline-block rounded bg-[#E4E9E7] dark:bg-[#444B4D] px-[3px] py-[1px] text-[12px] font-bold leading-none text-slate-700 dark:text-[#FFFDFA] select-none"
        title={t('char_counts_hint')}
      >
        <span ref={chipLineRef}>
          <span ref={chipTextRef} className="inline-block">{chipText}</span>
          <span ref={chipStrutRef} aria-hidden="true" className="inline-block h-0 w-0" />
        </span>
      </span>
      {/* Disabled (empty box): the group takes the picked muted gray #8A8F98 - label,
          info icon and checkbox border alike (halo stays) - so the control reads as
          inactive at a glance */}
      <label className={`group flex items-center gap-[7px] select-none ${anyFilled ? 'cursor-pointer' : 'cursor-not-allowed disabled-row'}`}>
        <span className="inline-flex items-center gap-1 rounded-md bg-black/[0.03] dark:bg-transparent px-1 py-0.5">
          <span title={t('needs_editing_hint')} className="inline-flex items-center" onClick={(e) => e.preventDefault()}>
            {/* Weblate's own info icon (weblate/static/icons/info.svg), verbatim path: an
                outlined ring with an "i", fill only, no stroke */}
            <svg width="11" height="11" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true" className="text-slate-400 dark:text-[#BFC3C7] group-[.disabled-row]:text-[#8A8F98] transition-colors duration-100 ease-out">
              <path d="m7 14c-3.92 0-7-3.08-7-7s3.08-7 7-7 7 3.08 7 7-3.08 7-7 7zm0-2c2.8 0 5-2.2 5-5s-2.2-5-5-5-5 2.2-5 5 2.2 5 5 5zm1-7h-2v-2h2zm0 6h-2v-5h2z" />
            </svg>
          </span>
          <span className="text-[12px] font-bold text-slate-700 dark:text-[#FFFDFA] group-[.disabled-row]:text-[#8A8F98] transition-colors duration-100 ease-out">
            {t('needs_editing')}
          </span>
        </span>
        {/* The mockup's checkbox, from Weblate's computed styles: a small box with a
            light-blue border and a permanent soft blue halo (Bootstrap's focus ring:
            0 0 0 .25rem rgba(13,110,253,.25) over #86B7FE). Checked: the box fills
            with the theme accent plus a white check, the halo stays */}
        <span className="relative inline-flex">
          <input
            type="checkbox"
            checked={item.status === 'needs_review'}
            disabled={!anyFilled}
            onChange={(e) => setFlag(e.target.checked)}
            className="peer appearance-none w-[13px] h-[13px] rounded-[3px] border-[0.75px] border-[#8AB4F8] dark:border-[#89AEE4] group-[.disabled-row]:border-[#8A8F98] bg-transparent cursor-pointer transition-colors duration-100 ease-out shadow-[0_0_0_2.75px_rgba(13,110,253,0.25)] checked:bg-[var(--accent-primary)] checked:border-transparent disabled:cursor-not-allowed"
          />
          <Check
            className="pointer-events-none absolute inset-0 m-auto w-[8px] h-[8px] text-white opacity-0 peer-checked:opacity-100 transition-opacity duration-100 ease-out"
            strokeWidth={6.125}
          />
        </span>
      </label>
    </div>
  );
};
