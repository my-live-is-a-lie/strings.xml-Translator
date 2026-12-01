import React, { useState } from 'react';
import { Check, Info } from 'lucide-react';
import type { ResourceItem } from '../types';
import { countItemChars } from '../utils/editor/charCount';
import { useT } from '../i18n/i18n';

interface Props {
  item: ResourceItem;
  onChange: (item: ResourceItem) => void;
}

/**
 * Under the translation box: the "needs editing" mark (the string stays in the Review filter until it
 * is edited and saved, or unticked and saved) and the character counter translated/original.
 */
export const NeedsEditingRow: React.FC<Props> = ({ item, onChange }) => {
  const { t } = useT();
  const [showHint, setShowHint] = useState(false);
  const checked = item.status === 'needs_review';
  const counts = countItemChars(item);
  const hasTranslation =
    item.type === 'string' ? !!item.target.trim() : item.items.some((x) => !!x.target.trim());

  return (
    <>
      <div className="flex items-center justify-between gap-2 pt-1.5 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            role="checkbox"
            aria-checked={checked}
            disabled={!hasTranslation && !checked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange({ ...item, status: checked ? 'translated' : 'needs_review' })}
            className="flex items-center gap-2 rounded-lg px-1 py-0.5 cursor-pointer select-none disabled:opacity-40 disabled:cursor-default focus:outline-none"
          >
            <span
              className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition ${
                checked
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-slate-400 dark:border-slate-500'
              }`}
            >
              {checked && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
            </span>
            <span data-i18n className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">
              {t('needs_editing')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowHint((v) => !v)}
            aria-expanded={showHint}
            aria-label={t('needs_editing_info')}
            title={t('needs_editing_info')}
            className="p-1 rounded-full text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition cursor-pointer focus:outline-none"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
        <span
          dir="ltr"
          data-testid="char-counter"
          className="shrink-0 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#171D27] text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300"
        >
          {counts.target}/{counts.source}
        </span>
      </div>
      {showHint && (
        <p data-i18n className="px-1 pt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          {t('needs_editing_hint')}
        </p>
      )}
    </>
  );
};
