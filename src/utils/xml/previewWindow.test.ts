import { describe, expect, it } from 'vitest';
import { buildRowOffsets, enteringShift, rowTop, rowsInWindow } from './previewWindow';

const uniform = (count: number, height = 18) => buildRowOffsets(count, () => height);

describe('rowsInWindow', () => {
  it('returns nothing for a file with no rows', () => {
    expect(rowsInWindow(buildRowOffsets(0, () => 18), 0, 500)).toEqual({ start: 0, end: 0, top: 0, bottom: 0 });
  });

  it('keeps a one-line file in the document whole', () => {
    const slice = rowsInWindow(uniform(1), 0, 500);
    expect(slice).toEqual({ start: 0, end: 1, top: 0, bottom: 0 });
  });

  it('keeps a file shorter than the viewport whole', () => {
    const slice = rowsInWindow(uniform(5), 0, 500);
    expect(slice.start).toBe(0);
    expect(slice.end).toBe(5);
    expect(slice.bottom).toBe(0);
  });

  it('covers the viewport and the overscan, and leaves the rest to the spacers', () => {
    const offsets = uniform(1000);
    const slice = rowsInWindow(offsets, 0, 180, 2);
    // ten rows fit in 180px, plus two either side
    expect(slice.start).toBe(0);
    expect(slice.end).toBe(12);
    expect(slice.top).toBe(0);
    expect(slice.bottom).toBe(offsets[1000] - offsets[12]);
  });

  it('follows the scroll position and keeps the rows above and below it', () => {
    const offsets = uniform(1000);
    const slice = rowsInWindow(offsets, 900, 180, 2);
    expect(slice.start).toBe(48);
    expect(slice.end).toBe(62);
    expect(slice.top).toBe(offsets[48]);
    expect(slice.bottom).toBe(offsets[1000] - offsets[62]);
  });

  it('includes a row taller than the viewport instead of skipping it', () => {
    // row 3 carries an explanation taller than the panel; scrolled to the middle of it
    const offsets = buildRowOffsets(6, (index) => (index === 3 ? 400 : 18));
    const slice = rowsInWindow(offsets, 100, 180, 0);
    expect(slice.start).toBeLessThanOrEqual(3);
    expect(slice.end).toBeGreaterThan(3);
  });

  it('clamps a scroll position past the end', () => {
    const offsets = uniform(10);
    const slice = rowsInWindow(offsets, 99999, 180, 1);
    expect(slice.end).toBe(10);
    expect(slice.bottom).toBe(0);
    expect(slice.top).toBeLessThanOrEqual(offsets[10]);
  });

  it('renders a row at a scroll position that lands between two rows', () => {
    const offsets = uniform(10);
    const slice = rowsInWindow(offsets, 5, 180, 0);
    expect(slice.start).toBe(0);
    expect(slice.end).toBe(10);
  });
});

describe('rowTop', () => {
  it('clamps to the table', () => {
    const offsets = uniform(4);
    expect(rowTop(offsets, -3)).toBe(0);
    expect(rowTop(offsets, 99)).toBe(offsets[4]);
    expect(rowTop(offsets, 2)).toBe(36);
  });
});

describe('enteringShift', () => {
  const none = { start: 20, end: 40 };

  it('is zero when nothing entered', () => {
    expect(enteringShift([{ index: 25, height: 30, top: -50 }], () => 0, none, 0)).toBe(0);
  });

  it('counts the height a row brings in above the viewport that the table did not know', () => {
    expect(enteringShift([{ index: 18, height: 30, top: -50 }], () => 0, none, 0)).toBe(30);
  });

  it('counts only the difference when the table already had a stale height', () => {
    expect(enteringShift([{ index: 18, height: 30, top: -50 }], () => 24, none, 0)).toBe(6);
  });

  it('ignores rows that enter below the top edge of the viewport', () => {
    expect(enteringShift([{ index: 41, height: 30, top: 400 }], () => 0, none, 0)).toBe(0);
  });

  it('adds up every row of a window that was replaced by a jump', () => {
    const notes = [
      { index: 3, height: 20, top: -90 },
      { index: 5, height: 30, top: -40 },
    ];
    expect(enteringShift(notes, () => 0, none, 0)).toBe(50);
  });
});

// The rows drawn must reach further than the viewport by more than one frame of scrolling: the
// browser paints the new scroll position before the new window is in the document, so whatever the
// overscan does not cover is a frame of empty panel. Measured on his file at x8 CPU, a 400px wheel
// step was the worst case.
describe('the window keeps a frame of scroll in hand', () => {
  const lineH = 17.875;
  const count = 1166;
  const offsets = buildRowOffsets(count, () => lineH);
  const viewport = 665;
  const worstFrame = 400;

  it('draws rows above and below the viewport for a scroll of one frame', () => {
    for (const scrollTop of [0, 2000, 5000, 12000, offsets[count] - viewport]) {
      const win = rowsInWindow(offsets, scrollTop, viewport);
      const drawnTop = offsets[win.start];
      const drawnBottom = offsets[win.end];
      expect(drawnTop).toBeLessThanOrEqual(Math.max(0, scrollTop - worstFrame));
      expect(drawnBottom).toBeGreaterThanOrEqual(Math.min(offsets[count], scrollTop + viewport + worstFrame));
    }
  });
});
