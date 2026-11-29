import React from 'react';
import { Clock } from 'lucide-react';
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
  const hasTokensToday = totals.inputTokens + totals.outputTokens + totals.thinkingTokens > 0;
  const todayAmount = hasTokensToday
    ? inOut(totals.inputTokens, totals.outputTokens + totals.thinkingTokens, true)
    : [t('usage_chars_n', compactCount(totals.chars, thousand))];
  const lastAmount: string[] = !last
    ? []
    : last.inputTokens != null && last.outputTokens != null
      ? inOut(last.inputTokens, last.outputTokens, false)
      : [t('usage_chars_n', formatCount(last.chars))];
  const lastSeconds = last?.ms != null ? `${last.ms >= 9950 ? Math.round(last.ms / 1000) : (last.ms / 1000).toFixed(1)}${t('usage_seconds')}` : '';

  // Label words stay gray; the number (with K / ألف) is white and semibold.
  const withNum = (str: string) => {
    const m = str.match(/\d[\d,.]*(?: ?(?:K|ألف))?/);
    if (!m || m.index == null) return str;
    return (
      <>
        {str.slice(0, m.index)}
        <span className="font-semibold text-slate-900 dark:text-white">{m[0]}</span>
        {str.slice(m.index + m[0].length)}
      </>
    );
  };
  const cells = (items: string[]) =>
    items.length === 1 ? (
      <bdi className="whitespace-nowrap col-span-3">{withNum(items[0])}</bdi>
    ) : (
      items.map((x, k) => (
        <bdi key={k} className="whitespace-nowrap">
          {withNum(x)}
        </bdi>
      ))
    );
  return (
    <div
      id="usage-meter-line"
      className="relative pe-[48px] ps-3 max-[340px]:ps-2 sm:ps-4 py-1.5 min-h-[40px] flex items-center text-[10px] max-[340px]:text-[9.5px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#131720]"
    >
      <div className="grid min-w-0 grid-cols-[auto_auto_auto_auto_auto] justify-start gap-x-2.5 max-[340px]:gap-x-1.5 gap-y-0.5">
        {totals.requests > 0 && last && (
          <>
            <span data-i18n className="whitespace-nowrap">
              {t('usage_last').split(' ')[0]}
              <span className="max-[380px]:hidden">{t('usage_last').slice(t('usage_last').split(' ')[0].length)}</span>
            </span>
            {cells(lastAmount)}
            <bdi className="whitespace-nowrap font-semibold text-slate-900 dark:text-white">{lastSeconds}</bdi>
          </>
        )}
        {totals.requests === 0 ? (
          <span data-i18n className="col-span-full">
            {t('usage_empty')}
          </span>
        ) : (
          <>
            <span data-i18n className="whitespace-nowrap">
              {t('usage_today')}
            </span>
            {cells(todayAmount)}
          </>
        )}
      </div>
      <button
        type="button"
        onClick={openUsagePanel}
        aria-label={t('usage_details')}
        title={t('usage_details')}
        className="absolute end-3 top-0 bottom-0 my-auto w-7 h-7 flex items-center justify-center rounded-lg text-[#1EB996] bg-[#1EB996]/15 ring-1 ring-inset ring-[#1EB996]/25 hover:bg-[#1EB996]/25 active:scale-95 transition cursor-pointer"
      >
        <Clock className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
};
