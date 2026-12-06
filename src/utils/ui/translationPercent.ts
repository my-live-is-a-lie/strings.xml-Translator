/**
 * Translation progress as a whole percent.
 *
 * It floors, so 100 is only shown once every item is translated. Rounding used
 * to show 100% while a few strings were still untranslated (e.g. 319 of 320
 * strings), which read as "done" when the work was not.
 */
export function translationPercent(translated: number, total: number): number {
  if (total <= 0) return 0;
  if (translated >= total) return 100;
  // Multiply first: (29 / 100) * 100 is 28.999999999999996 in floating point and would floor to 28.
  return Math.floor((translated * 100) / total);
}
