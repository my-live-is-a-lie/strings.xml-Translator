import { describe, expect, it } from 'vitest';
import { translationPercent } from './translationPercent';

describe('translationPercent', () => {
  it('shows 100 only when every item is translated', () => {
    expect(translationPercent(320, 320)).toBe(100);
    expect(translationPercent(319, 320)).toBe(99);
    expect(translationPercent(316, 320)).toBe(98);
    expect(translationPercent(1, 200)).toBe(0);
    expect(translationPercent(0, 18)).toBe(0);
    expect(translationPercent(6, 18)).toBe(33);
  });

  it('never rounds up past the real share', () => {
    for (let total = 1; total <= 50; total++) {
      for (let translated = 0; translated <= total; translated++) {
        const percent = translationPercent(translated, total);
        // integer comparison: percent <= translated / total * 100, without floating point
        expect(percent * total).toBeLessThanOrEqual(translated * 100);
        if (percent === 100) expect(translated).toBe(total);
      }
    }
  });

  it('is exact for shares that are not representable in floating point', () => {
    expect(translationPercent(29, 100)).toBe(29);
    expect(translationPercent(57, 100)).toBe(57);
    expect(translationPercent(29, 50)).toBe(58);
    for (let total = 1; total <= 300; total++) {
      for (let translated = 0; translated < total; translated++) {
        expect(translationPercent(translated, total)).toBe(Math.floor((translated * 100) / total));
      }
    }
  });

  it('handles an empty project', () => {
    expect(translationPercent(0, 0)).toBe(0);
  });
});
