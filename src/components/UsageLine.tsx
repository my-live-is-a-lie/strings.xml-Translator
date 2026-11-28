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

  const tokensToday = totals.inputTokens + totals.outputTokens + totals.thinkingTokens;
  const thousand = t('usage_thousand');
  const todayAmount = tokensToday > 0 ? t('usage_tokens_n', compactCount(tokensToday, thousand)) : t('usage_chars_n', compactCount(totals.chars, thousand));
  const lastAmount = !last
    ? ''
    : last.tokens != null
      ? t('usage_tokens_n', formatCount(last.tokens))
      : t('usage_chars_n', formatCount(last.chars));
  const lastSeconds = last?.ms != null ? ` · ${(last.ms / 1000).toFixed(1)} ${t('usage_seconds')}` : '';

  return (
    <div
      id="usage-meter-line"
      className="px-3 sm:px-4 pb-2 -mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#131720]"
    >
      {totals.requests === 0 ? (
        <span data-i18n>{t('usage_empty')}</span>
      ) : (
        <>
          <span>
            <span data-i18n>{t('usage_last')}</span> <bdi className="font-semibold text-slate-700 dark:text-slate-200">{lastAmount}</bdi>
            <bdi>{lastSeconds}</bdi>
          </span>
          <span aria-hidden="true">|</span>
          <span>
            <span data-i18n>{t('usage_today')}</span>{' '}
            <bdi className="font-semibold text-slate-700 dark:text-slate-200">{totals.requests === 1 ? t('usage_request_one') : t('usage_requests_n', formatCount(totals.requests))}</bdi>{totals.failed > 0 && <bdi> ({t('usage_failed_n', formatCount(totals.failed))})</bdi>} ·{' '}
            <bdi>{todayAmount}</bdi>
          </span>
        </>
      )}
      <span aria-hidden="true">|</span>
      <button type="button" onClick={openUsagePanel} className="text-[#1EB996] hover:underline cursor-pointer">
        <span data-i18n>{t('usage_details')}</span>
      </button>
    </div>
  );
};
