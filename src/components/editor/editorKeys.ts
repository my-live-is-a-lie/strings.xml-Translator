// Small pure helpers the editor shares: whether a text starts right-to-left, and how an ICU field path is
// written as a key and read back. They take their arguments and return a value.
import type { IcuFieldPath } from '../../utils/qa/placeholderCheck';

/** Placeholders (%d, %1$s, {count}) and tags are not words: they do not decide the direction. */
export const startsRtl = (text: string): boolean => {
  const words = text
    .replace(/%(?:\d+\$)?[-+ 0#]*\d*(?:\.\d+)?[a-zA-Z%]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/<[^>]*>/g, ' ');
  const m = words.match(/[\p{L}]/u);
  return !!m && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(m[0]);
};

export const icuPathKey = (path: IcuFieldPath): string => path.map((p) => (p === null ? 't' : p)).join(':');

export const icuPathFromKey = (key: string): IcuFieldPath =>
  key.split(':').map((s) => (s === 't' ? null : Number(s))) as IcuFieldPath;

/**
 * Characters a clause body or a text run cannot hold without changing the block's structure.
 * The fields view promises that its structure cannot be broken by typing, so a stray `{`/`}`
 * would silently reassemble into a damaged block: the fields view would then disappear (its
 * model no longer parses) and the hard save gate would refuse the string, a dead end the user
 * never chose. Braces are stripped as they are typed; the Raw text view stays the way to add or
 * remove clauses on purpose.
 */
export const stripIcuStructureChars = (value: string): string => value.replace(/[{}]/g, '');
