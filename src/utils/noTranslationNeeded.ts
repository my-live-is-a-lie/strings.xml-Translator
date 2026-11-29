// Decides whether a segment has nothing a translator could change, so it can be returned as is
// without a cache lookup, a request or any tokens.

const ICU_BLOCK = /\{[^{}]*,\s*(?:plural|select|selectordinal)\s*,/;
const EMAIL = /^[^\s@<>{}%\\]+@[^\s@<>{}%\\]+\.[^\s@<>{}%\\]{2,}$/;
const URL_LIKE = /^(?:https?:\/\/|www\.)[^\s<>{}]+$/i;
const RESOURCE_REF = /^@(?:string|plurals|array)\/[A-Za-z0-9_]+$/;

/** Removes placeholders, format tokens, HTML tags, entities and escapes, leaving what a person would read. */
function stripSyntax(text: string): string {
  // A \uXXXX escape is a real character: decode it first so a letter written that way still counts.
  let out = text.replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  // Nested braces are removed from the inside out.
  for (let i = 0; i < 8 && /\{[^{}]*\}/.test(out); i++) out = out.replace(/\{[^{}]*\}/g, ' ');
  return out
    .replace(/%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[a-zA-Z%]/g, ' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, ' ')
    .replace(/\\[nrt'"@?\\]/g, ' ');
}

/**
 * True when the segment holds no letter in any script once placeholders, tags and escapes are
 * removed (digits, punctuation, symbols, a lone placeholder), or is a whole-string email address,
 * URL or resource reference. Digits stay as they are. A string with an ICU plural/select block
 * is never skipped here, so the block always goes through its structural checks.
 */
export function noTranslationNeeded(segment: string): boolean {
  if (typeof segment !== 'string') return false;
  const trimmed = segment.trim();
  if (!trimmed) return true;
  if (ICU_BLOCK.test(trimmed)) return false;
  if (EMAIL.test(trimmed) || URL_LIKE.test(trimmed) || RESOURCE_REF.test(trimmed)) return true;
  return !/\p{L}/u.test(stripSyntax(trimmed));
}
