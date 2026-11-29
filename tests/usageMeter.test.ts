// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import { compactCount, dailyUsageSink, localDateKey, recordUsage } from '../src/utils/usageMeter';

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

describe('usage meter totals', () => {
  beforeEach(() => localStorage.clear());

  it('groups by provider and model and tracks hasTokens', () => {
    recordUsage({ providerType: 'gemini', model: 'gemini-2.5-flash', chars: 10, inputTokens: 100, outputTokens: 20, thinkingTokens: 5 });
    recordUsage({ providerType: 'gemini', model: 'gemini-2.5-flash', chars: 30, inputTokens: 50, outputTokens: 10 });
    recordUsage({ providerType: 'gemini', model: 'gemini-2.5-pro', chars: 1, inputTokens: 1, outputTokens: 1 });
    recordUsage({ providerType: 'deepl', chars: 40 });
    const rows = dailyUsageSink.byModel();
    expect(rows).toHaveLength(3);
    const flash = rows.find((r) => r.model === 'gemini-2.5-flash')!;
    expect(flash).toMatchObject({ requests: 2, chars: 40, inputTokens: 150, outputTokens: 30, thinkingTokens: 5, hasTokens: true });
    expect(rows.find((r) => r.providerType === 'deepl')).toMatchObject({ requests: 1, chars: 40, hasTokens: false, inputTokens: 0 });
    expect(dailyUsageSink.totals()).toMatchObject({ requests: 4, chars: 81, inputTokens: 151, outputTokens: 31, thinkingTokens: 5 });
  });

  it('last request folds thinking into output, and is null-token for chars-only providers', () => {
    recordUsage({ providerType: 'gemini', model: 'm', chars: 5, inputTokens: 10, outputTokens: 3, thinkingTokens: 7, ms: 1200 });
    expect(dailyUsageSink.last()).toMatchObject({ inputTokens: 10, outputTokens: 10, tokens: 20, ms: 1200 });
    recordUsage({ providerType: 'deepl', chars: 9 });
    expect(dailyUsageSink.last()).toMatchObject({ inputTokens: null, outputTokens: null, tokens: null, chars: 9 });
  });

  it('reset clears the day', () => {
    recordUsage({ providerType: 'deepl', chars: 9 });
    dailyUsageSink.reset();
    expect(dailyUsageSink.totals().requests).toBe(0);
    expect(dailyUsageSink.last()).toBeNull();
  });
});

describe('stored last request', () => {
  it('ignores garbage values', () => {
    localStorage.setItem(KEY, JSON.stringify({ date: localDateKey(), rows: {}, last: { ms: 'abc', chars: 'x', inputTokens: -4, outputTokens: 3, tokens: 3, providerType: 5 } }));
    expect(dailyUsageSink.last()).toMatchObject({ ms: null, chars: 0, inputTokens: null, outputTokens: 3, providerType: '' });
  });
});

describe('compactCount', () => {
  it('keeps small numbers exact and shortens large ones', () => {
    expect(compactCount(9999, 'K')).toBe('9,999');
    expect(compactCount(10000, 'K')).toBe('10K');
    expect(compactCount(12345, 'K')).toBe('12.3K');
    expect(compactCount(150000, 'K')).toBe('150K');
    expect(compactCount(12345, 'ألف')).toBe('12.3 ألف');
    expect(compactCount(999499, 'K')).toBe('999K');
    expect(compactCount(999999, 'K')).toBe('1M');
    expect(compactCount(1250000, 'K')).toBe('1.3M');
    expect(compactCount(1250000, 'ألف', 'مليون')).toBe('1.3 مليون');
  });
});
