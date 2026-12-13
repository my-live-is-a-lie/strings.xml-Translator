// The marked set is Weblate's, character for character, and nothing else is marked.
import { describe, expect, it } from 'vitest';
import { INVISIBLE_CHAR_SOURCE, markerFor } from './highlightedTextareaHelpers';

const MARKED = new RegExp(`^${INVISIBLE_CHAR_SOURCE}$`);

describe('invisible character markers', () => {
  it('covers every character Weblate marks', () => {
    const weblate = [
      '\t', '\u00A0', '\u00AD', '\u1680', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004',
      '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200A', '\u202F', '\u205F', '\u3000',
    ];
    for (const ch of weblate) {
      expect(MARKED.test(ch), `U+${ch.codePointAt(0)!.toString(16)}`).toBe(true);
    }
  });

  it('leaves the bidi controls and the zero-width joiners unmarked', () => {
    const unmarked = ['\u200B', '\u200C', '\u200D', '\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E'];
    for (const ch of unmarked) {
      expect(MARKED.test(ch), `U+${ch.codePointAt(0)!.toString(16)}`).toBe(false);
    }
  });

  it("draws Weblate's symbol inside the box", () => {
    expect(markerFor('\t').glyph).toBe('\u2192');
    expect(markerFor('\u00A0').glyph).toBe('\u02DA');
    expect(markerFor('\u2009').glyph).toBe('\u02D9');
    expect(markerFor('\u202F').glyph).toBe('\u02D8');
    // The remaining space separators share the ordinary-space dot.
    expect(markerFor('\u2000').glyph).toBe('\u00B7');
    expect(markerFor('\u1680').glyph).toBe('\u00B7');
  });
});
