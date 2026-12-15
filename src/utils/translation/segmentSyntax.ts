/**
 * Marking the Android syntax of a segment before it is sent, and putting it back in the reply.
 *
 * It lives here, not with the provider settings, because it needs the ICU brace reader in
 * `qa/placeholderCheck`: a component that only reads the provider list must not load the whole checker.
 */
import { findClauseBodyOpens } from '../qa/placeholderCheck';
import { toArabicIndicDigits } from './translatorCore';

interface ProtectedToken {
  rawToken: string; // Exact original syntax token, e.g. %1$d, \"%1$s\", @string/msg_threads
  /** True for an ICU clause body (`{He}` in a `select`): text ICU replaces, not syntax. */
  isClauseText?: boolean;
  surrogateId: string; // e.g. 987100
  surrogateText: string; // What we put into the text sent to API
  position: 'start' | 'end' | 'before_punct' | 'middle';
  trailingPunct?: string;
}

// Protect Android syntax tokens in a single line/segment before sending to API
export function protectSegmentSyntax(segment: string): {
  cleanText: string;
  tokens: ProtectedToken[];
  usesEscapedDoubleQuotes: boolean;
} {
  const usesEscapedDoubleQuotes = segment.includes('\\"');
  const tokens: ProtectedToken[] = [];

  // Match:
  // 1. Escaped-quote wrapped format specifiers: \"%1$s\", \'%s\'
  // 2. Parenthesized format specifiers: (%d), (%1$s)
  // 3. Compound format specifiers like %1$d/%2$d
  // 4. Standard Android printf format specifiers: %1$s, %2$d, %s, %d, %1$.1f, %.2f, %%
  // 5. Android @string/... or @plurals/... resource references
  // 6. ICU placeholders {0}, {count} and inline HTML tags <b>, </b>, etc.
  const syntaxRegex =
    /(\\"%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]\\"|\\'%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]\\'|%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]\/%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]|%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]|@(?:string|plurals|array)\/[a-zA-Z0-9_]+|\{[a-zA-Z0-9_-]+\}|<\/?[a-zA-Z][^>]*>)/gi;

  const trimmedSeg = segment.trim();
  // Offsets of ICU clause bodies, so `{He}` inside a `select` is known to be translatable
  // text while `{count}` is a placeholder. Without this the two are indistinguishable by
  // their text alone.
  const clauseBodyOpens = findClauseBodyOpens(segment);

  let cleaned = segment.replace(syntaxRegex, (match, _g1, offset) => {
    const idx = tokens.length;
    const surrogateId = `98710${idx}`;
    const isQuoted =
      (match.startsWith('\\"') && match.endsWith('\\"')) ||
      (match.startsWith("\\'") && match.endsWith("\\'"));
    const surrogateText = isQuoted ? `"${surrogateId}"` : surrogateId;

    const beforeText = segment.slice(0, offset).trim();
    const afterText = segment.slice(offset + match.length).trim();

    let position: ProtectedToken['position'] = 'middle';
    let trailingPunct: string | undefined;

    if (!beforeText) {
      position = 'start';
    } else if (!afterText) {
      position = 'end';
    } else if (/^[?.!؟،,:;)]+$/.test(afterText)) {
      position = 'before_punct';
      trailingPunct = afterText;
    }

    tokens.push({
      rawToken: match,
      isClauseText: clauseBodyOpens.has(offset),
      surrogateId,
      surrogateText,
      position,
      trailingPunct,
    });

    return surrogateText;
  });

  // Unescape remaining \' and \" for cleaner natural-language API input (we re-apply \" if source used it)
  cleaned = cleaned.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\?/g, '?');

  // Avoid unused variable warning
  void trimmedSeg;

  return { cleanText: cleaned, tokens, usesEscapedDoubleQuotes };
}

/**
 * True when re-inserting `rawToken` would duplicate structure the reply already carries.
 *
 * Shape tokens (`{name:type}`, `offset:`, `=0`, `#`, `%s`, `<b>`, `@string/...`) are pure
 * syntax: ICU never translates them, so if the reply has the same token it is already in
 * place and inserting another copy would break the block. Clause bodies (`{He}` inside a
 * `select`) are the opposite: ICU *replaces* them with the translation, so the absence of
 * the English text is the expected, correct outcome and must not trigger an insertion.
 */
function reinsertedTokenWouldDuplicate(result: string, rawToken: string): boolean {
  const inner = rawToken.startsWith('{') && rawToken.endsWith('}') ? rawToken.slice(1, -1) : '';
  // `{name}` (plain placeholder) and `{name, type}` (ICU argument) are syntax;
  // `{He}` / `{Some words}` are clause text.
  if (inner && /^[A-Za-z0-9_-]+$/.test(inner)) return result.includes(rawToken);
  if (inner.includes(',')) return result.includes(rawToken);
  if (/^\{\s*(?:offset:|=\d)/.test(rawToken)) return result.includes(rawToken);
  if (rawToken === '#' || rawToken.startsWith('%') || rawToken.startsWith('<') || rawToken.startsWith('@')) {
    return result.includes(rawToken);
  }
  // Quoted printf specifiers ("\%1$s\", \'%s\') are syntax too, not clause text: they start
  // with a quote, so the checks above miss them, but dropping one would silently lose the
  // specifier (the old guarantee re-inserted them).
  if (rawToken.includes('%')) return result.includes(rawToken);
  // Anything else is translatable clause text: never re-insert it.
  return true;
}

// Restore protected syntax tokens into the translated segment and guarantee none are missing
export function restoreSegmentSyntax(
  translated: string,
  tokens: ProtectedToken[],
  usesEscapedDoubleQuotes: boolean
): string {
  let result = translated;

  tokens.forEach((tk, idx) => {
    const arabicId = toArabicIndicDigits(tk.surrogateId);
    const isQuotedToken =
      (tk.rawToken.startsWith('\\"') && tk.rawToken.endsWith('\\"')) ||
      (tk.rawToken.startsWith("\\'") && tk.rawToken.endsWith("\\'"));

    if (isQuotedToken) {
      // Replace quoted surrogate variations: "987100", «987100», \"987100\", or bare 987100
      const quotedPattern = new RegExp(
        `(?:\\\\?["'«»“”]\\s*)?(?:${tk.surrogateId}|${arabicId}|\\[\\s*#\\s*${idx}\\s*#\\s*\\])(?:\\s*\\\\?["'«»“”])?`,
        'g'
      );
      result = result.replace(quotedPattern, tk.rawToken);
    } else {
      const barePattern = new RegExp(
        `(?:${tk.surrogateId}|${arabicId}|\\[\\s*#\\s*${idx}\\s*#\\s*\\])`,
        'g'
      );
      result = result.replace(barePattern, tk.rawToken);
    }

    // Guarantee: If the translation engine stripped the surrogate token, insert rawToken in its structural position
    // A token whose *meaning* survived must not be re-inserted: an ICU clause such as `{He}`
    // is translatable text, so when the reply already carries that text inside a clause
    // (`male {أعجبه}`) there is nothing to restore. Comparing only the raw string would append
    // the English `{He}` a second time, which ICU then reads as a stray placeholder.
    // Clause text is what ICU replaces, so a translation that no longer contains the
    // English words inside the clause is the expected result, never a lost token.
    if (!tk.isClauseText && !result.includes(tk.rawToken) && !reinsertedTokenWouldDuplicate(result, tk.rawToken)) {
      const trimmedRes = result.trim();
      if (tk.position === 'start') {
        result = `${tk.rawToken} ${trimmedRes}`;
      } else if (tk.position === 'end') {
        result = `${trimmedRes} ${tk.rawToken}`;
      } else if (tk.position === 'before_punct') {
        const punctMatch = trimmedRes.match(/([?.!؟،,:;)]+)$/);
        if (punctMatch) {
          const base = trimmedRes.slice(0, trimmedRes.length - punctMatch[1].length).trimEnd();
          result = `${base} ${tk.rawToken}${punctMatch[1]}`;
        } else {
          result = `${trimmedRes} ${tk.rawToken}`;
        }
      } else {
        result = `${trimmedRes} ${tk.rawToken}`;
      }
    }
  });

  // If the original segment escaped double quotes (\"), ensure any unescaped double quotes in the translation are also escaped as \"
  if (usesEscapedDoubleQuotes) {
    result = result.replace(/(?<!\\)"/g, '\\"');
  }

  return result;
}
