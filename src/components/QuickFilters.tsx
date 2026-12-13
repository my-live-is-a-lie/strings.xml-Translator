import React, { useMemo } from 'react';
import { ListFilter } from 'lucide-react';
import { ResourceItem } from '../types';
import {
  availableTypeFilters,
  QUICK_FILTER_IDS,
  quickFilterCounts,
  QuickFilterId,
  toggleQuickFilter,
  toggleQuickFilterBar,
  useQuickFilters,
} from '../utils/qa/quickFilters';
import { useT } from '../i18n/i18n';

const LABELS: Record<QuickFilterId, { ar: string; en: string }> = {
  new: { ar: 'جديد', en: 'New' },
  review: { ar: 'يحتاج مراجعة', en: 'Needs review' },
  untranslated: { ar: 'غير مترجم', en: 'Untranslated' },
  translated: { ar: 'مترجم', en: 'Translated' },
  ai: { ar: 'ذكاء اصطناعي', en: 'AI' },
  manual: { ar: 'يدوي', en: 'Manual' },
  plural: { ar: 'صيغ الجمع', en: 'Plurals' },
  array: { ar: 'المصفوفات', en: 'Arrays' },
};

interface Props {
  appLang: 'ar' | 'en';
  className?: string;
}

interface BarProps extends Props {
  /** All strings of the open file: filters with nothing to show are dimmed and can't be switched on. */
  items: ResourceItem[];
}

/** Press feedback for the filter chips and the Filters button: the control shrinks while the finger or mouse is
 *  held down, stays shrunk while it is held, and returns when it is released. Moving the pointer off the control
 *  while it is held releases it, so a drag away never leaves a chip stuck small. Touch fires the same pointer
 *  events, so one handler covers both. */
function usePressState() {
  const [pressed, setPressed] = React.useState(false);
  const isInside = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      setPressed(true);
    },
    onPointerUp: () => setPressed(false),
    onPointerCancel: () => setPressed(false),
    onPointerLeave: () => setPressed(false),
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!isInside(e)) setPressed(false);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === ' ' || e.key === 'Enter') setPressed(true);
    },
    onKeyUp: () => setPressed(false),
    onBlur: () => setPressed(false),
  };
  return { pressed, handlers };
}

/** Toggle button; shows how many filters are active. */
export const QuickFilterButton: React.FC<Props> = ({ appLang: _appLang, className = '' }) => {
  const { t } = useT();
  const { active, open } = useQuickFilters();
  const { pressed, handlers } = usePressState();
  return (
    <button
      type="button"
      data-quick-filters-btn
      data-pressed={pressed ? 'true' : undefined}
      aria-expanded={open}
      onClick={toggleQuickFilterBar}
      {...handlers}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border font-medium cursor-pointer select-none shadow-sm ${
        active.length > 0
          ? 'bg-[#0B57D0]/10 dark:bg-slate-800 border-[#0B57D0]/40 dark:border-[#A8C7FA]/40 text-slate-900 dark:text-slate-100'
          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-transparent text-slate-800 dark:text-slate-200'
      } ${className}`}
    >
      <ListFilter className="w-4 h-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
      <span data-i18n>{t('filters')}</span>
      {active.length > 0 && (
        <span
          className="min-w-4 h-4 px-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] text-white dark:text-slate-900 text-[10px] leading-4 text-center tabular-nums"
          aria-label={t('active_filters', active.length)}
        >
          {active.length}
        </span>
      )}
    </button>
  );
};

/** The row of toggle chips; only rendered while the bar is open. */
export const QuickFilterBar: React.FC<BarProps> = ({ appLang, items, className = '' }) => {
  const { t } = useT();
  const { active, open } = useQuickFilters();
  const counts = useMemo(() => quickFilterCounts(items), [items]);
  const typeFilters = useMemo(() => availableTypeFilters(items), [items]);
  const isAr = appLang === 'ar';
  if (!open) return null;
  return (
    <div
      data-quick-filters-bar
      role="group"
      aria-label={t('string_filters')}
      className={`flex items-center gap-1.5 flex-wrap ${className}`}
    >
      {QUICK_FILTER_IDS.filter(
        (id) =>
          id === 'plural' || id === 'array'
            ? typeFilters.includes(id) || active.includes(id)
            : counts[id] > 0 || active.includes(id)
      ).map((id) => {
        const on = active.includes(id);
        return (
          <FilterChip key={id} id={id} on={on} label={isAr ? LABELS[id].ar : LABELS[id].en} onToggle={() => toggleQuickFilter(id, items)} />
        );
      })}
    </div>
  );
};

/** One chip: pill when off, soft near-square when on, and it shrinks while it is held. */
const FilterChip: React.FC<{ id: QuickFilterId; on: boolean; label: string; onToggle: () => void }> = ({ id, on, label, onToggle }) => {
  const { pressed, handlers } = usePressState();
  return (
    <button
      type="button"
      data-filter={id}
      aria-pressed={on}
      data-pressed={pressed ? 'true' : undefined}
      {...handlers}
      onClick={onToggle}
      className={`px-3 py-1 border text-xs font-medium cursor-pointer select-none ${
        on
          ? 'rounded-[6px] bg-[#0B57D0] dark:bg-[#A8C7FA] border-transparent text-white dark:text-slate-900'
          : 'rounded-[13px] bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
      }`}
    >
      {label}
    </button>
  );
};
