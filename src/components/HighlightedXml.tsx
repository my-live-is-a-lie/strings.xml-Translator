import { Fragment, useMemo, type ReactNode } from 'react';

/**
 * Display-only syntax colouring for the XML preview.
 *
 * The tokens concatenate back to the exact input string, so the rendered <pre> holds the same
 * characters it always did: selection, copy and the generated file are unaffected. Colour is the
 * only thing added - no weights, no italics, no isolation - so glyph metrics, wrapping and bidi
 * order stay put.
 */

type TokenType = 'text' | 'punct' | 'tag' | 'attr' | 'string' | 'comment' | 'decl';

type Token = { type: TokenType; value: string };

const NAME = /[A-Za-z_:][\w.:-]*/y;

export function tokenizeXml(xml: string): Token[] {
  const tokens: Token[] = [];
  const push = (type: TokenType, value: string) => {
    if (value) tokens.push({ type, value });
  };

  let i = 0;
  while (i < xml.length) {
    const nextTag = xml.indexOf('<', i);
    if (nextTag === -1) {
      push('text', xml.slice(i));
      break;
    }
    if (nextTag > i) push('text', xml.slice(i, nextTag));
    i = nextTag;

    if (xml.startsWith('<!--', i)) {
      const close = xml.indexOf('-->', i + 4);
      const end = close === -1 ? xml.length : close + 3;
      push('comment', xml.slice(i, end));
      i = end;
      continue;
    }

    if (xml.startsWith('<![CDATA[', i)) {
      const close = xml.indexOf(']]>', i + 9);
      const end = close === -1 ? xml.length : close + 3;
      push('string', xml.slice(i, end));
      i = end;
      continue;
    }

    if (xml.startsWith('<?', i)) {
      const close = xml.indexOf('?>', i + 2);
      const end = close === -1 ? xml.length : close + 2;
      push('punct', '<?');
      push('decl', xml.slice(i + 2, close === -1 ? xml.length : close));
      if (close !== -1) push('punct', '?>');
      i = end;
      continue;
    }

    if (xml.startsWith('</', i)) {
      push('punct', '</');
      i += 2;
      NAME.lastIndex = i;
      const name = NAME.exec(xml);
      if (name) {
        push('tag', name[0]);
        i += name[0].length;
      }
      const close = xml.indexOf('>', i);
      const end = close === -1 ? xml.length : close + 1;
      push('punct', xml.slice(i, end));
      i = end;
      continue;
    }

    // Opening tag: `<`, name, then attributes until `>` or `/>`.
    push('punct', '<');
    i += 1;
    NAME.lastIndex = i;
    const name = NAME.exec(xml);
    if (name) {
      push('tag', name[0]);
      i += name[0].length;
    }

    while (i < xml.length) {
      const space = /^[\s]+/.exec(xml.slice(i));
      if (space) {
        push('text', space[0]);
        i += space[0].length;
        continue;
      }
      if (xml.startsWith('/>', i)) {
        push('punct', '/>');
        i += 2;
        break;
      }
      if (xml[i] === '>') {
        push('punct', '>');
        i += 1;
        break;
      }
      NAME.lastIndex = i;
      const attr = NAME.exec(xml);
      if (!attr) {
        push('punct', xml[i]);
        i += 1;
        continue;
      }
      push('attr', attr[0]);
      i += attr[0].length;
      const eq = /^\s*=\s*/.exec(xml.slice(i));
      if (eq) {
        push('punct', eq[0]);
        i += eq[0].length;
      }
      const quote = xml[i];
      if (quote === '"' || quote === "'") {
        const close = xml.indexOf(quote, i + 1);
        const end = close === -1 ? xml.length : close + 1;
        push('string', xml.slice(i, end));
        i = end;
      }
    }
  }

  return tokens;
}

const CLASS: Record<TokenType, string | null> = {
  text: null,
  punct: 'xml-tok-punct',
  tag: 'xml-tok-tag',
  attr: 'xml-tok-attr',
  string: 'xml-tok-string',
  comment: 'xml-tok-comment',
  decl: 'xml-tok-decl',
};

export type { Token, TokenType };

/** The same tokens, split at every newline so the preview can render one element per line and
 *  slip a row of its own under any line without disturbing the others. */
export function tokenizeXmlLines(xml: string): Token[][] {
  const lines: Token[][] = [[]];
  for (const token of tokenizeXml(xml)) {
    const parts = token.value.split('\n');
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ type: token.type, value: part });
    });
  }
  return lines;
}

export const tokenClassName = (type: TokenType): string | null => CLASS[type];

// Latin and technical runs inside a translated value: placeholders, Latin words and entities.
// Each one is isolated so the bidi algorithm cannot move it out of its logical place in an
// Arabic line. Display only: every branch returns the characters it was given, in order.
const TECH_RUN = '%(?:\\d+\\$)?[-+ 0-9.]*[bcdefgopsx]|[A-Za-z][A-Za-z0-9_.:-]*|&(?:#\\d+|#x[0-9a-fA-F]+|[A-Za-z]+);';

export function isolateRuns(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = new RegExp(TECH_RUN, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(<Fragment key={`${keyPrefix}-t${match.index}`}>{text.slice(last, match.index)}</Fragment>);
    }
    nodes.push(
      <span key={`${keyPrefix}-i${match.index}`} className="bidi-iso">
        {match[0]}
      </span>
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(<Fragment key={`${keyPrefix}-t${last}`}>{text.slice(last)}</Fragment>);
  return nodes;
}

const HighlightedXml = ({ xml }: { xml: string }) => {
  const tokens = useMemo(() => tokenizeXml(xml), [xml]);
  return (
    <>
      {tokens.map((token, index) => {
        // A value is one paragraph of its own direction; the tags and attributes around it are
        // isolated Latin, so neither can drag the other out of place in an RTL translation.
        if (token.type === 'text') {
          return (
            <span key={index} className="bidi-value">
              {isolateRuns(token.value, `t${index}`)}
            </span>
          );
        }
        return (
          <span key={index} className={`${CLASS[token.type]} bidi-iso`}>
            {token.value}
          </span>
        );
      })}
    </>
  );
};

export default HighlightedXml;
