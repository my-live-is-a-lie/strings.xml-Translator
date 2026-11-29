// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { dailyUsageSink, localDateKey, recordUsage } from '../src/utils/usageMeter';

const KEY = 'app_usage_meter_daily_v1';

describe('usage meter storage', () => {
  beforeEach(() => localStorage.clear());

  it('ignores damaged rows instead of throwing', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        date: localDateKey(),
        rows: { a: null, b: { providerType: 'gemini', model: 'm', requests: 'x', chars: 5 }, c: 7 },
        last: null,
      })
    );
    expect(() => dailyUsageSink.totals()).not.toThrow();
    const t = dailyUsageSink.totals();
    expect(t.requests).toBe(0);
    expect(t.chars).toBe(5);
    expect(Number.isNaN(t.inputTokens)).toBe(false);
  });

  it('keeps recording after a damaged row', () => {
    localStorage.setItem(KEY, JSON.stringify({ date: localDateKey(), rows: { a: null }, last: null }));
    recordUsage({ providerType: 'gemini', model: 'm', chars: 5, inputTokens: 1, outputTokens: 2 });
    expect(dailyUsageSink.totals().requests).toBe(1);
  });

  it('starts from zero on a different date and on unreadable data', () => {
    localStorage.setItem(KEY, JSON.stringify({ date: '2020-01-01', rows: { a: { requests: 5 } }, last: null }));
    expect(dailyUsageSink.totals().requests).toBe(0);
    localStorage.setItem(KEY, '{bad');
    expect(dailyUsageSink.totals().requests).toBe(0);
  });
});
