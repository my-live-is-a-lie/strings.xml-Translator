import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useDialog } from '../utils/useDialog';
import { useT } from '../i18n/i18n';
import { dailyUsageSink, formatCount, onOpenUsagePanel, useDailyUsage } from '../utils/usageMeter';
import { getActiveProvider } from '../utils/translator';

const NAMES: Record<string, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  deepl: 'DeepL',
  lara: 'Lara',
  yandex: 'Yandex',
  google_cloud: 'Google Cloud',
  microsoft: 'Azure',
  libretranslate: 'LibreTranslate',
};

/** Today's usage per provider/model. Opens from the "Details" links. */
export const UsagePanel: React.FC = () => {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { totals, rows } = useDailyUsage();
  const close = () => setOpen(false);
  const dialogRef = useDialog(open, close);
  useEffect(() => onOpenUsagePanel(() => setOpen(true)), []);
  if (!open) return null;

  const active = getActiveProvider();
  const outTotal = totals.outputTokens + totals.thinkingTokens;
  const cards: Array<[string, number]> = [
    [t('usage_requests'), totals.requests],
    [t('usage_in_tokens'), totals.inputTokens],
    [t('usage_out_tokens'), outTotal],
    [t('usage_chars'), totals.chars],
  ];
  const dash = '—';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4" onClick={close}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="usage-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#1E1F20] border border-slate-200/80 dark:border-slate-800/80 m3-elevation-3 p-5 sm:p-6 outline-none"
      >
        <div className="flex items-start justify-between gap-3 pb-4">
          <div>
            <h2 data-i18n id="usage-title" className="text-lg font-semibold text-slate-900 dark:text-white">
              {t('usage_title')}
            </h2>
            <p data-i18n className="text-xs text-slate-500 dark:text-slate-400">{t('usage_today_device')}</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t('close')}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pb-4">
          {cards.map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-slate-200 dark:border-[#2F384B] bg-slate-50 dark:bg-[#171C27] px-3 py-2.5">
              <div data-i18n className="text-[11px] text-slate-500 dark:text-slate-400">{label}</div>
              <bdi className="text-xl font-bold text-slate-900 dark:text-white">{formatCount(value)}</bdi>
            </div>
          ))}
        </div>

        {rows.length === 0 ? (
          <p data-i18n className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">{t('usage_empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-[#2F384B]">
                  <th data-i18n className="py-2 px-2 text-start font-medium">{t('usage_col_model')}</th>
                  <th data-i18n className="py-2 px-2 text-end whitespace-nowrap font-medium">{t('usage_requests')}</th>
                  <th data-i18n className="py-2 px-2 text-end whitespace-nowrap font-medium">{t('usage_col_in')}</th>
                  <th data-i18n className="py-2 px-2 text-end whitespace-nowrap font-medium">{t('usage_col_out')}</th>
                  <th data-i18n className="py-2 px-2 text-end whitespace-nowrap font-medium">{t('usage_col_think')}</th>
                  <th data-i18n className="py-2 px-2 text-end whitespace-nowrap font-medium">{t('usage_chars')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isCurrent = r.providerType === active.type && (!r.model || r.model === active.model);
                  return (
                    <tr
                      key={`${r.providerType}|${r.model}`}
                      className={`border-b border-slate-100 dark:border-[#232936] ${isCurrent ? 'bg-emerald-500/5' : ''}`}
                    >
                      <td className="py-2 px-2 text-start">
                        <bdi className="text-slate-800 dark:text-slate-100">
                          {NAMES[r.providerType] ?? r.providerType}
                          {r.model ? ` · ${r.model}` : ''}
                        </bdi>
                        {isCurrent && (
                          <span data-i18n className="ms-2 px-1.5 py-0.5 rounded bg-[#1EB996]/20 text-[#1EB996] text-[10px]">
                            {t('usage_current')}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-end whitespace-nowrap">
                        <bdi>{formatCount(r.requests)}</bdi>
                        {r.failed > 0 && <bdi className="block text-[10px] text-amber-500">{t('usage_failed_n', formatCount(r.failed))}</bdi>}
                      </td>
                      <td className="py-2 px-2 text-end whitespace-nowrap"><bdi>{r.hasTokens ? formatCount(r.inputTokens) : dash}</bdi></td>
                      <td className="py-2 px-2 text-end whitespace-nowrap"><bdi>{r.hasTokens ? formatCount(r.outputTokens) : dash}</bdi></td>
                      <td className="py-2 px-2 text-end whitespace-nowrap"><bdi>{r.hasTokens ? formatCount(r.thinkingTokens) : dash}</bdi></td>
                      <td className="py-2 px-2 text-end whitespace-nowrap"><bdi>{formatCount(r.chars)}</bdi></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-4">
          <button
            type="button"
            onClick={() => dailyUsageSink.reset()}
            className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-[#2F384B] text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#202634] cursor-pointer"
          >
            <span data-i18n>{t('usage_reset')}</span>
          </button>
          <span data-i18n className="text-[11px] text-slate-500 dark:text-slate-400">{t('usage_resets_midnight')}</span>
        </div>
      </div>
    </div>
  );
};
