// The export settings card: the fallback and comment switches, the "only the active filter" box and the
// quick filter pills that mirror the editor's filter. It draws the state it is given and calls back.
import React from 'react';
import { Filter, Sliders } from 'lucide-react';
import { sourceLangLabel } from '../../shared/sourceLang';
import type { FilterStatus, SourceFilter, TranslationProject } from '../../types';
import type { ExportOptions } from '../../utils/xml/xmlExporter';

export const ExportSettings: React.FC<{
  t: (key: string, ...args: unknown[]) => string;
  isAr: boolean;
  project: TranslationProject;
  options: ExportOptions;
  setOptions: React.Dispatch<React.SetStateAction<ExportOptions>>;
  fallbackForcedByFilter: boolean;
  effectiveFallbackToSource: boolean;
  hasStringArray: boolean;
  activeFilterLabel: string;
  filteredCount: number;
  totalCount: number;
  untranslatedCount: number;
  translatedCount: number;
  reviewCount: number;
  aiCount: number;
  manualCount: number;
  activeFilterStatus: FilterStatus;
  activeSourceFilter: SourceFilter;
  setFilterStatus: (status: FilterStatus) => void;
  setSourceFilter: (source: SourceFilter) => void;
}> = ({
  t, isAr, project, options, setOptions, fallbackForcedByFilter, effectiveFallbackToSource,
  hasStringArray, activeFilterLabel, filteredCount, totalCount, untranslatedCount, translatedCount,
  reviewCount, aiCount, manualCount, activeFilterStatus, activeSourceFilter, setFilterStatus,
  setSourceFilter,
}) => (
  <>
          {/* Export Settings */}
          <div className="bg-slate-50/60 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-200/70 dark:border-slate-800/80 space-y-3">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-slate-500" />
              <span data-i18n>{t('export_options')}</span>
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <label
                  className={`flex items-center gap-2 text-slate-700 dark:text-slate-300 ${
                    fallbackForcedByFilter ? 'cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <input
                    id="export-fallback-toggle"
                    type="checkbox"
                    checked={effectiveFallbackToSource}
                    aria-disabled={fallbackForcedByFilter || undefined}
                    aria-describedby={fallbackForcedByFilter ? 'export-fallback-forced' : undefined}
                    onChange={(e) => {
                      if (fallbackForcedByFilter) {
                        // The filter decides here: put the box back the way the export runs.
                        e.target.checked = true;
                        return;
                      }
                      setOptions({ ...options, fallbackToSource: e.target.checked });
                    }}
                    onKeyDown={(e) => {
                      if (fallbackForcedByFilter && (e.key === ' ' || e.key === 'Enter')) e.preventDefault();
                    }}
                    className={`rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] ${
                      fallbackForcedByFilter ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                    }`}
                  />
                  <span data-i18n>
                    {t('fallback_to_english_for_untranslated', sourceLangLabel(project.sourceLang, isAr))}
                  </span>
                </label>
                {fallbackForcedByFilter ? (
                  <p id="export-fallback-forced" className="mt-1 ps-6 text-xs leading-snug text-slate-500 dark:text-slate-400">
                    {t('fallback_forced_by_untranslated_filter')}
                  </p>
                ) : (
                  !effectiveFallbackToSource &&
                  hasStringArray && (
                    <p id="export-array-keeps-items" className="mt-1 ps-6 text-xs leading-snug text-slate-500 dark:text-slate-400">
                      {t('array_keeps_items_without_fallback')}
                    </p>
                  )
                )}
              </div>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.autoEscapeApostrophes}
                  onChange={(e) => setOptions({ ...options, autoEscapeApostrophes: e.target.checked })}
                  className="rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] cursor-pointer"
                />
                <span data-i18n>
                  {t('auto_escape_apostrophes_for_aapt2')}
                </span>
              </label>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.includeComments}
                  onChange={(e) => setOptions({ ...options, includeComments: e.target.checked })}
                  className="rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] cursor-pointer"
                />
                <span data-i18n>{t('include_comments')}</span>
              </label>
            </div>

            {/* Active Filter Export Option */}
            <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-700/70 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    id="export-only-matching-filter-checkbox"
                    type="checkbox"
                    checked={Boolean(options.onlyMatchingFilter)}
                    onChange={(e) =>
                      setOptions({ ...options, onlyMatchingFilter: e.target.checked })
                    }
                    className="rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] cursor-pointer"
                  />
                  <span data-i18n>
                    {t('export_only_strings_matching_active')}
                  </span>
                </label>

                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#D3E3FD]/80 text-[#041E49] dark:bg-[#0842A0]/70 dark:text-white tabular-nums">
                  <Filter className="w-3 h-3" />
                  <span>
                    {activeFilterLabel}: {filteredCount}/{totalCount}
                  </span>
                </span>
              </div>

              {/* Quick Filter Selector Pills synced with Active Filter */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: t('all'), count: totalCount },
                    ...(untranslatedCount > 0
                      ? [
                          {
                            id: 'untranslated',
                            label: t('untranslated'),
                            count: untranslatedCount,
                          },
                        ]
                      : []),
                    ...(translatedCount > 0
                      ? [
                          {
                            id: 'translated',
                            label: t('translated'),
                            count: translatedCount,
                          },
                        ]
                      : []),
                    ...(reviewCount > 0
                      ? [
                          {
                            id: 'needs_review',
                            label: t('needs_review'),
                            count: reviewCount,
                          },
                        ]
                      : []),
                  ] as const
                ).map((chip) => {
                  const isSelected =
                    activeFilterStatus === chip.id && activeSourceFilter === 'all';
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        setFilterStatus(chip.id as FilterStatus);
                        setSourceFilter('all');
                        setOptions((prev) => ({
                          ...prev,
                          onlyMatchingFilter: chip.id !== 'all' ? true : prev.onlyMatchingFilter,
                        }));
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#0B57D0] text-white dark:bg-[#A8C7FA] dark:text-[#062E6F]'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{chip.label}</span>
                      <span className="tabular-nums">({chip.count})</span>
                    </button>
                  );
                })}

                {(
                  [
                    ...(aiCount > 0
                      ? [{ id: 'ai' as SourceFilter, label: t('ai_translated'), count: aiCount }]
                      : []),
                    ...(manualCount > 0
                      ? [{ id: 'manual' as SourceFilter, label: t('manual_input'), count: manualCount }]
                      : []),
                  ]
                ).map((srcChip) => {
                  const isSelected = activeSourceFilter === srcChip.id;
                  return (
                    <button
                      key={srcChip.id}
                      type="button"
                      onClick={() => {
                        const nextSource = activeSourceFilter === srcChip.id ? 'all' : srcChip.id;
                        setSourceFilter(nextSource);
                        if (nextSource !== 'all') {
                          setFilterStatus('all');
                          setOptions((prev) => ({ ...prev, onlyMatchingFilter: true }));
                        }
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#1EB996] text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{srcChip.label}</span>
                      <span className="tabular-nums">({srcChip.count})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
  </>
);
