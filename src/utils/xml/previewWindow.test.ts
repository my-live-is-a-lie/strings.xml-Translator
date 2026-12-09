import { describe, expect, it } from 'vitest';
import { buildRowOffsets, rowTop, rowsInWindow } from './previewWindow';

const uniform = (count: number, height = 18) => buildRowOffsets(count, () => height);

describe('rowsInWindow', () => {
  it('returns nothing for a file with no rows', () => {
    expect(rowsInWindow(buildRowOffsets(0, () => 18), 0, 500)).toEqual({ start: 0, end: 0, top: 0, bottom: 0 });
  });

  it('keeps a one-line file in the document whole', () => {
    const window = rowsInWindow(uniform(1), 0, 500);
    expect(window).toEqual({ start: 0, end: 1, top: 0, bottom: 0 });
  });

  it('keeps a file shorter than the viewport whole', () => {
    const window = rowsInWindow(uniform(5), 0, 500);
    expect(window.start).toBe(0);
    expect(window.end).toBe(5);
    expect(window.bottom).toBe(0);
  });

  it('covers the viewport and the overscan, and leaves the rest to the spacers', () => {
    const offsets = uniform(1000);
    const window = rowsInWindow(offsets, 0, 180, 2);
    // ten rows fit in 180px, plus two either side
    expect(window.start).toBe(0);
    expect(window.end).toBe(12);
    expect(window.top).toBe(0);
    expect(window.bottom).toBe(offsets[1000] - offsets[12]);
  });

  it('follows the scroll position and keeps the rows above and below it', () => {
    const offsets = uniform(1000);
    const window = rowsInWindow(offsets, 900, 180, 2);
    expect(window.start).toBe(48);
    expect(window.end).toBe(62);
    expect(window.top).toBe(offsets[48]);
    expect(window.bottom).toBe(offsets[1000] - offsets[62]);
  });

  it('includes a row taller than the viewport instead of skipping it', () => {
    // row 3 carries an explanation taller than the panel; scrolled to the middle of it
    const offsets = buildRowOffsets(6, (index) => (index === 3 ? 400 : 18));
    const window = rowsInWindow(offsets, 100, 180, 0);
    expect(window.start).toBeLessThanOrEqual(3);
    expect(window.end).toBeGreaterThan(3);
  });

  it('clamps a scroll position past the end', () => {
    const offsets = uniform(10);
    const window = rowsInWindow(offsets, 99999, 180, 1);
    expect(window.end).toBe(10);
    expect(window.bottom).toBe(0);
    expect(window.top).toBeLessThanOrEqual(offsets[10]);
  });

  it('renders a row at a scroll position that lands between two rows', () => {
    const offsets = uniform(10);
    const window = rowsInWindow(offsets, 5, 180, 0);
    expect(window.start).toBe(0);
    expect(window.end).toBe(10);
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
