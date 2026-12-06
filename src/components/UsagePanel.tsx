import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useDialog } from '../utils/editor/useDialog';
import { useT } from '../i18n/i18n';
import { dailyUsageSink, formatCount, onOpenUsagePanel, useDailyUsage } from '../utils/translation/usageMeter';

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

const CELL = 'py-2.5 px-0.5 text-center text-[10px] max-[340px]:text-[9.5px] font-normal tabular-nums text-slate-800 dark:text-slate-200 border-t border-s border-slate-200/70 dark:border-[#232a38]';
const HEAD = 'py-2.5 px-0.5 text-center text-[10px] font-normal text-slate-500 dark:text-[#8b95a7] bg-slate-50 dark:bg-[#171C27] border-s border-slate-200/70 dark:border-[#232a38]';

/** Model name as the row title: full name; long names get a smaller font and wrap onto more lines. */
const ModelTitle: React.FC<{ model: string; provider: string }> = ({ model, provider }) => {
  const name = model || provider;
  const long = name.length > 14;
  return (
    <bdi className={`block break-words ${long ? 'text-[9px] leading-[1.15]' : 'text-[10.5px] leading-snug'} text-slate-900 dark:text-slate-100`} title={name}>
      {name}
    </bdi>
  );
};

/** Today's usage: a summary strip plus one table row per model. Opens from the "Details" links. */
export const UsagePanel: React.FC = () => {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { totals, rows } = useDailyUsage();
  const close = () => {
    setOpen(false);
    setConfirming(false);
  };
  const dialogRef = useDialog(open, close);
  useEffect(() => onOpenUsagePanel(() => setOpen(true)), []);
  if (!open) return null;

  const outTotal = totals.outputTokens + totals.thinkingTokens;
  const summary: Array<[string, string, boolean]> = [
    [t('usage_col_in'), formatCount(totals.inputTokens), false],
    [t('usage_col_out'), formatCount(outTotal), false],
    [t('usage_col_total'), formatCount(totals.inputTokens + outTotal), true],
    [t('usage_col_req'), formatCount(totals.requests), false],
    [t('usage_col_chars'), formatCount(totals.chars), false],
  ];
  const dash = '—';
  const charOnly = Array.from(new Set(rows.filter((r) => !r.hasTokens).map((r) => NAMES[r.providerType] ?? r.providerType)));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 max-[340px]:p-2" onClick={close}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="usage-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#1E1F20] border border-slate-200/80 dark:border-slate-800/80 m3-elevation-3 px-3.5 max-[340px]:px-2.5 py-4 sm:p-6 outline-none"
      >
        <div className="flex items-start justify-between gap-3 px-1 pb-3.5">
          <div className="flex items-baseline gap-2 flex-wrap">
            <h2 data-i18n id="usage-title" className="text-[15px] font-semibold text-slate-900 dark:text-white">
              {t('usage_title')}
            </h2>
            <p data-i18n className="text-[11px] text-slate-500 dark:text-[#8b95a7]">{t('usage_today_only')}</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t('close')}
            className="p-1.5 -m-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-5 mb-3.5 overflow-hidden rounded-xl border border-slate-200 dark:border-[#2a3141] bg-slate-50 dark:bg-[#171C27]">
          {summary.map(([label, value, accent], i) => (
            <div key={label} className={`px-0.5 py-2.5 text-center ${i > 0 ? 'border-s border-slate-200/70 dark:border-[#232a38]' : ''}`}>
              <div data-i18n className="text-[10px] text-slate-500 dark:text-[#8b95a7]">{label}</div>
              <bdi className={`mt-1 block text-[11px] font-semibold tabular-nums ${accent ? 'text-[var(--accent-primary)]' : 'text-slate-900 dark:text-slate-100'}`}>{value}</bdi>
            </div>
          ))}
        </div>

        {rows.length === 0 ? (
          <p data-i18n className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">{t('usage_empty')}</p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-[#2a3141]">
            <table className="w-full table-fixed">
              <thead>
                <tr>
                  <th data-i18n className={`${HEAD} w-[94px] max-[340px]:w-[68px] sm:w-[28%] !text-start !px-2.5 border-s-0`}>{t('usage_col_model')}</th>
                  <th data-i18n className={HEAD}>{t('usage_col_in')}</th>
                  <th data-i18n className={HEAD}>{t('usage_col_out')}</th>
                  <th data-i18n className={HEAD}>{t('usage_col_total')}</th>
                  <th data-i18n className={HEAD}>{t('usage_col_req')}</th>
                  <th data-i18n className={HEAD}>{t('usage_col_chars')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const provider = NAMES[r.providerType] ?? r.providerType;
                  const out = r.outputTokens + r.thinkingTokens;
                  return (
                    <tr key={`${r.providerType}|${r.model}`}>
                      <td className={`${CELL} !text-start !px-2.5 border-s-0`}>
                        <ModelTitle model={r.model} provider={provider} />
                        {r.model && (
                          <bdi className="block truncate text-[9px] leading-snug text-slate-500 dark:text-[#8b95a7]">{provider}</bdi>
                        )}
                      </td>
                      <td className={CELL}><bdi>{r.hasTokens ? formatCount(r.inputTokens) : dash}</bdi></td>
                      <td className={CELL}><bdi>{r.hasTokens ? formatCount(out) : dash}</bdi></td>
                      <td className={CELL}><bdi>{r.hasTokens ? formatCount(r.inputTokens + out) : dash}</bdi></td>
                      <td className={CELL}><bdi>{formatCount(r.requests)}</bdi></td>
                      <td className={CELL}><bdi>{formatCount(r.chars)}</bdi></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 px-1 pt-3.5 min-h-[44px]">
          {confirming ? (
            <>
              <span data-i18n className="text-[11px] text-slate-700 dark:text-slate-200">{t('usage_reset_q')}</span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="px-2.5 py-2 text-[11px] text-slate-500 dark:text-[#8b95a7] hover:underline cursor-pointer"
                >
                  <span data-i18n>{t('usage_cancel')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dailyUsageSink.reset();
                    setConfirming(false);
                  }}
                  className="px-2.5 py-2 text-[11px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  <span data-i18n>{t('usage_reset_confirm')}</span>
                </button>
              </span>
            </>
          ) : (
            <>
              {charOnly.length > 0 ? (
                <span data-i18n className="text-[11px] text-slate-500 dark:text-[#8b95a7]">{t('usage_chars_only_note', charOnly.join(', '))}</span>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="shrink-0 px-1 py-2 text-[11px] text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                <span data-i18n>{t('usage_reset')}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
