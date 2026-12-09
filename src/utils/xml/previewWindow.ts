// Windowing for the export dialog's XML preview: which rows of the generated file are in the
// document for a given scroll position, and where each row sits. Display only: the XML that gets
// copied or saved is built elsewhere and never passes through here.

// Rows the preview keeps above and below the visible slice. Enough that a flick shows real lines at
// the new position before the next render lands, and few enough that the document stays small.
export const PREVIEW_OVERSCAN = 12;

// The slice of rows to render, and the height the rows left out above and below it stand for.
export type RowWindow = { start: number; end: number; top: number; bottom: number };

/**
 * Cumulative top offset of every row, with the total height as the last entry. Rows are not all the
 * same height: a line that carries an explanation is followed by a row of its own.
 */
export function buildRowOffsets(count: number, heightOf: (index: number) => number): Float64Array {
  const offsets = new Float64Array(Math.max(0, count) + 1);
  for (let index = 0; index < count; index++) {
    offsets[index + 1] = offsets[index] + Math.max(0, heightOf(index));
  }
  return offsets;
}

/** Top of one row, clamped to the table so a line number from elsewhere cannot fall off it. */
export function rowTop(offsets: Float64Array, index: number): number {
  const last = offsets.length - 1;
  if (last < 0) return 0;
  const at = Math.max(0, Math.min(last, index));
  return offsets[at];
}

/**
 * The rows that cover `viewportHeight` from `scrollTop`, widened by `overscan` on both sides. A row
 * taller than the viewport is included as soon as any part of it is visible, so it is never skipped
 * for being too big to fit.
 */
export function rowsInWindow(
  offsets: Float64Array,
  scrollTop: number,
  viewportHeight: number,
  overscan: number = PREVIEW_OVERSCAN
): RowWindow {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0, top: 0, bottom: 0 };
  const total = offsets[count];
  const top = Math.max(0, Math.min(total, scrollTop));
  const bottomEdge = top + Math.max(0, viewportHeight);

  // First row whose bottom edge is past the top of the viewport.
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1] > top) hi = mid;
    else lo = mid + 1;
  }
  const firstVisible = lo;

  // First row that starts at or past the bottom edge of the viewport.
  lo = firstVisible;
  hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid] >= bottomEdge) hi = mid;
    else lo = mid + 1;
  }
  const lastVisible = lo;

  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(count, lastVisible + overscan);
  return { start, end, top: offsets[start], bottom: Math.max(0, total - offsets[end]) };
}
