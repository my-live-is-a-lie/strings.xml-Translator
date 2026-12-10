import { SourceChangeBadge } from './SourceChangeDiff';
import React, { useState } from 'react';
import { AlertCircle, CheckSquare, RotateCcw, ShieldAlert, Sparkles, Square } from 'lucide-react';
import { ResourceItem } from '../types';
import { ItemQaResult } from '../utils/qa/placeholderCheck';
import { engineLabel } from '../utils/translation/translator';
import { useT } from '../i18n/i18n';
import { breakAfterUnderscores } from './keyBreaks';

export function highlightText(text: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed || !text) return text;

  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);

  if (parts.length <= 1) return text;

  const lowerQuery = trimmed.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === lowerQuery ? (
      <mark
        key={idx}
        className="bg-amber-200/90 dark:bg-amber-500/35 text-slate-900 dark:text-amber-100 rounded-xs px-0.5 font-semibold"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

interface StringListRowProps {
  item: ResourceItem;
  isSelected: boolean;
  isChecked: boolean;
  searchQuery: string;
  isAr: boolean;
  /** Shows the bulk-selection checkbox */
  selectable: boolean;
  qa?: ItemQaResult;
  onSelect: (id: string) => void;
  onToggleChecked: (id: string) => void;
  onResetItemHistory?: (id: string) => void;
}

/**
 * One row of the string list. The whole row is selected through a stretched, real button underneath the content,
 * so the checkbox and reset controls are separate buttons instead of being nested inside another one.
 */
const StringListRowBase: React.FC<StringListRowProps> = ({
  item,
  isSelected,
  isChecked,
  searchQuery,
  isAr,
  selectable: onBulkUpdateTranslations,
  qa,
  onSelect,
  onToggleChecked,
  onResetItemHistory,
}) => {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  // Preview snippets (prefer the sub-item matching the search for plurals and arrays)
  let sourceSnippet = '';
  let targetSnippet = '';
  const trimmedQuery = searchQuery.trim().toLowerCase();
  if (item.type === 'string') {
    sourceSnippet = item.source || '';
    targetSnippet = item.target || '';
  } else {
    const subItems = item.items || [];
    const matchedSubItem = trimmedQuery
      ? subItems.find(
          (sub) =>
            (sub.source || '').toLowerCase().includes(trimmedQuery) ||
            (sub.target || '').toLowerCase().includes(trimmedQuery)
        )
      : undefined;
    const previewItem = matchedSubItem || subItems[0];
    sourceSnippet = previewItem?.source || '';
    targetSnippet = previewItem?.target || '';
  }

  const padSide = isAr ? 'pr-5.5' : 'pl-5.5';
  const align = isAr ? 'right' : 'left';

  return (
    <div
      data-item-id={item.id}
      className={`relative w-full text-start px-3.5 py-2.5 rounded-2xl transition-all flex flex-col gap-1 m3-state-layer ${
        isSelected
          ? 'bg-[#E8F0FE] dark:bg-[#1E293B] shadow-xs ring-1 ring-[#0B57D0]/30 dark:ring-[#A8C7FA]/30'
          : isChecked
            ? 'bg-emerald-50/70 dark:bg-emerald-950/20 ring-1 ring-[#1EB996]/40'
            : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
      }`}
    >
      <button
        type="button"
        id={`string-item-${item.name}`}
        aria-current={isSelected ? 'true' : undefined}
        aria-label={item.name}
        onClick={() => onSelect(item.id)}
        className="absolute inset-0 rounded-2xl cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:focus-visible:outline-[#A8C7FA]"
      />
      <div className="pointer-events-none flex flex-col gap-1">
          {/* Header: Checkbox, Status, Key & Type */}
          {/* Always laid out left to right, in both UI languages: checkbox at the far left, reset right after it */}
          <div dir="ltr" className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {onBulkUpdateTranslations && (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isChecked}
                  aria-label={t('select_for_bulk_translation', item.name)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleChecked(item.id);
                  }}
                  className="pointer-events-auto relative z-10 p-0.5 -ms-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700/70 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition shrink-0 cursor-pointer"
                  title={t('select_for_bulk_translation_2')}
                >
                  {isChecked ? (
                    <CheckSquare className="w-3.5 h-3.5 text-[#1EB996]" />
                  ) : (
                    <Square className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
              {onResetItemHistory && (
                item.status !== 'untranslated' ? (
                  <button
                    type="button"
                    aria-label={t('reset_translation_of', item.name)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onResetItemHistory(item.id);
                    }}
                    className="pointer-events-auto relative z-10 p-0.5 -ms-1.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition shrink-0 cursor-pointer"
                    title={t('reset_individual_translation_history')}
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                ) : (
                  <span aria-hidden="true" className="w-[22px] -ms-1.5 shrink-0" />
                )
              )}
              <span
                dir="ltr"
                className={`font-mono text-xs break-words ${
                  isSelected
                    ? 'font-semibold text-[#0B57D0] dark:text-[#A8C7FA]'
                    : 'font-medium text-slate-800 dark:text-slate-200'
                }`}
              >
                <bdi>{breakAfterUnderscores(highlightText(item.name, searchQuery))}</bdi>
              </span>
              <SourceChangeBadge item={item} isAr={isAr} />
            </div>

            {/* Right: Type indicator on its own line above the controls; QA Badge, Source Badge (AI vs Manual) & Individual Reset Button pinned at the inline-end edge */}
            <div className="flex flex-col items-end gap-0.5 shrink-0">
              {/* Clean unboxed type indicator, above the controls instead of inline */}
              {item.type !== 'string' && (
                <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400">
                  {isAr ? (item.type === 'plural' ? 'جمع' : 'مصفوفة') : item.type}
                </span>
              )}
              <div className="flex items-center gap-1 shrink-0">
                {(() => {
                const itemQa = qa;
                if (!itemQa) return null;
                const tooltip = itemQa.issues
                  .map((i) => (isAr ? i.messageAr : i.messageEn))
                  .join('\n');
                return (
                  <span
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[9px] font-semibold ring-1 ring-rose-500/30"
                    title={tooltip}
                  >
                    <ShieldAlert className="w-2.5 h-2.5 shrink-0" />
                    <span>
                      {itemQa.hasPlaceholderIssue && itemQa.hasHtmlIssue
                        ? t('qa')
                        : itemQa.hasPlaceholderIssue
                          ? '%s'
                          : 'HTML'}
                    </span>
                  </span>
                );
              })()}
              {item.status === 'needs_review' ? (
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : null}
              {item.status !== 'untranslated' && (
                <>
                  {item.translationSource === 'ai' && (
                  <span
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                      item.translationSource === 'ai'
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    }`}
                    title={
                      item.translationSource === 'ai'
                        ? `${t('translated_with_ai')}${
                            item.translationEngine ? ` (${engineLabel(item.translationEngine)})` : ''
                          }`
                        : t('manual_input_2')
                    }
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                  </span>
                  )}

                </>
              )}
              </div>
            </div>
          </div>

          {/* Source English preview + target preview; the arrow expands / collapses clipped text */}
          {/* Tapping the texts (not the key line) expands / collapses them and the key */}
          <div
            className="pointer-events-auto relative z-10 cursor-pointer"
            onClick={() => setExpanded((v) => !v)}
          >
            <p
              dir="auto"
              style={{ textAlign: align }}
              className={`text-xs text-slate-600 dark:text-slate-400 ${expanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-1'} ${padSide}`}
            >
              {sourceSnippet ? (
                <bdi>{highlightText(sourceSnippet, searchQuery)}</bdi>
              ) : (
                <span data-i18n className="italic text-slate-400">{t('empty_string')}</span>
              )}
            </p>

            <p
              dir="auto"
              style={{ textAlign: align }}
              className={`text-[11px] mt-1 ${expanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-1'} ${padSide}`}
            >
              {targetSnippet ? (
                <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                  <bdi>{highlightText(targetSnippet, searchQuery)}</bdi>
                </span>
              ) : (
                <span data-i18n className="text-slate-600 dark:text-slate-400 italic">
                  {t('untranslated')}
                </span>
              )}
            </p>
          </div>
      </div>
    </div>
  );
};

export const StringListRow = React.memo(StringListRowBase);
