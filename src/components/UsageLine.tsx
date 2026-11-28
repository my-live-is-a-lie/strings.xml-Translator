import React from 'react';
import { BarChart3 } from 'lucide-react';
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
    return [t('usage_in_short', f(i)), t('usage_out_short', f(o)), t('usage_total_short', f(i + o))];
  };
  const parts = (items: string[]) =>
    items.map((x, k) => (
      <bdi key={k} className={k > 0 ? 'ms-5' : ''}>
        {x}
      </bdi>
    ));
  const hasTokensToday = totals.inputTokens + totals.outputTokens + totals.thinkingTokens > 0;
  const todayAmount = hasTokensToday
    ? inOut(totals.inputTokens, totals.outputTokens + totals.thinkingTokens, true)
    : [t('usage_chars_n', compactCount(totals.chars, thousand))];
  const lastAmount: string[] = !last
    ? []
    : last.inputTokens != null && last.outputTokens != null
      ? inOut(last.inputTokens, last.outputTokens, false)
      : [t('usage_chars_n', formatCount(last.chars))];
  const lastSeconds = last?.ms != null ? ` · ${(last.ms / 1000).toFixed(1)} ${t('usage_seconds')}` : '';

  const strong = 'font-semibold text-slate-700 dark:text-slate-200';
  return (
    <div
      id="usage-meter-line"
      className="relative pl-12 pr-3 sm:pr-4 pb-2 -mt-1 flex flex-col gap-0.5 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#131720]"
    >
      {totals.requests > 0 && last && (
        <div className="whitespace-nowrap">
          <span data-i18n>{t('usage_last')}</span> <span className={strong}>{parts(lastAmount)}</span>
          <bdi>{lastSeconds}</bdi>
        </div>
      )}
      <div>
        <span className="whitespace-nowrap">
          {totals.requests === 0 ? (
            <span data-i18n>{t('usage_empty')}</span>
          ) : (
            <>
              <span data-i18n>{t('usage_today')}</span> <span className={strong}>{parts(todayAmount)}</span>
            </>
          )}
        </span>
      </div>
      <button
        type="button"
        onClick={openUsagePanel}
        aria-label={t('usage_details')}
        title={t('usage_details')}
        className="absolute left-2 top-0 bottom-1 my-auto w-8 h-8 flex items-center justify-center rounded-lg text-[#1EB996] hover:bg-slate-200/70 dark:hover:bg-[#202634] cursor-pointer"
      >
        <BarChart3 className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
};
