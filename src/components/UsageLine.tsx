import React from 'react';
import { useT } from '../i18n/i18n';
import { formatCount, openUsagePanel, useDailyUsage, useShowUsageLine } from '../utils/usageMeter';

/** 9800 -> "9.8 ألف" / "9.8K"; small numbers stay exact. */
export function compactCount(n: number, thousand: string): string {
  if (n < 10000) return formatCount(n);
  const v = n / 1000;
  return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')} ${thousand}`.replace(/ K$/, 'K');
}

/** The small line under the editor buttons: last request and today's total. Hidden until switched on. */
export const UsageLine: React.FC = () => {
  const { t } = useT();
  const show = useShowUsageLine();
  const { totals, last } = useDailyUsage();
  if (!show) return null;

  const thousand = t('usage_thousand');
  const inOut = (i: number, o: number, compact: boolean) => {
    const f = (n: number) => (compact ? compactCount(n, thousand) : formatCount(n));
    return `${t('usage_in_short', f(i))} · ${t('usage_out_short', f(o))}`;
  };
  const hasTokensToday = totals.inputTokens + totals.outputTokens + totals.thinkingTokens > 0;
  const todayAmount = hasTokensToday
    ? inOut(totals.inputTokens, totals.outputTokens + totals.thinkingTokens, true)
    : t('usage_chars_n', compactCount(totals.chars, thousand));
  const lastAmount = !last
    ? ''
    : last.inputTokens != null && last.outputTokens != null
      ? inOut(last.inputTokens, last.outputTokens, false)
      : t('usage_chars_n', formatCount(last.chars));
  const lastSeconds = last?.ms != null ? ` · ${(last.ms / 1000).toFixed(1)} ${t('usage_seconds')}` : '';

  const strong = 'font-semibold text-slate-700 dark:text-slate-200';
  return (
    <div
      id="usage-meter-line"
      className="px-3 sm:px-4 pb-2 -mt-1 flex flex-col gap-0.5 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#131720]"
    >
      {totals.requests > 0 && last && (
        <div className="whitespace-nowrap">
          <span data-i18n>{t('usage_last')}</span> <bdi className={strong}>{lastAmount}</bdi>
          <bdi>{lastSeconds}</bdi>
        </div>
      )}
      <div className="flex items-center gap-4">
        <span className="whitespace-nowrap">
          {totals.requests === 0 ? (
            <span data-i18n>{t('usage_empty')}</span>
          ) : (
            <>
              <span data-i18n>{t('usage_today')}</span> <bdi className={strong}>{todayAmount}</bdi>
            </>
          )}
        </span>
        <button type="button" onClick={openUsagePanel} className="text-[#1EB996] hover:underline cursor-pointer whitespace-nowrap">
          <span data-i18n>{t('usage_details')}</span>
        </button>
      </div>
    </div>
  );
};
