import type { ResourceItem } from '../../types';
import type { QaIssue } from '../qa/placeholderCheck';

// Pure helpers behind the export dialog's XML preview. Display only: nothing here touches the
// XML that gets copied or saved.

// One occurrence of the search text: which line of the generated XML, which characters inside that
// line, and where it stands in the whole run of hits.
export type SearchHit = { line: number; start: number; end: number; index: number };

// Lower-cases without ever changing the length: a few characters grow when lower-cased ("İ" becomes
// two code units), and a longer haystack would move every hit after it to the wrong column.
function foldCase(text: string): string {
  let out = '';
  for (const ch of text) {
    const lower = ch.toLowerCase();
    out += lower.length === ch.length ? lower : ch;
  }
  return out;
}

// Every occurrence of `term` in reading order: line by line, and left to right inside a line, so
// two hits on the same line are two separate stops. Case-insensitive, because a search for a key
// name should find it whatever the tag around it looks like.
export function findSearchHits(lines: string[], term: string): SearchHit[] {
  const needle = foldCase(term);
  if (!needle) return [];
  const out: SearchHit[] = [];
  lines.forEach((line, index) => {
    const hay = foldCase(line);
    let at = hay.indexOf(needle);
    while (at >= 0) {
      out.push({ line: index, start: at, end: at + needle.length, index: out.length });
      at = hay.indexOf(needle, at + needle.length);
    }
  });
  return out;
}

// name="..." -> the first line that carries it. One pass over the file, so resolving N problems
// costs N lookups instead of N scans of the whole preview.
export function indexNameLines(lines: string[]): Map<string, number> {
  const index = new Map<string, number>();
  const attr = /name="([^"]*)"/g;
  lines.forEach((line, lineNo) => {
    attr.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = attr.exec(line)) !== null) {
      if (!index.has(match[1])) index.set(match[1], lineNo);
    }
  });
  return index;
}

// A problem inside a <plurals> or a <string-array> belongs to the <item> that carries it, not to the
// block's header line: the header names the whole block, so a mark there points at the wrong form.
// An issue with no sub-key is about the block itself, and that one stays on the header.
export function resolveIssueLine(
  lines: string[],
  nameIndex: Map<string, number>,
  issue: Pick<QaIssue, 'itemName' | 'subKey'>,
  item: Pick<ResourceItem, 'type'> | undefined
): number {
  const header = nameIndex.get(issue.itemName) ?? -1;
  if (header < 0) return -1;
  if (!item || !issue.subKey) return header;
  if (item.type !== 'plural' && item.type !== 'array') return header;
  const closing = item.type === 'plural' ? '</plurals>' : '</string-array>';
  const end = lines.findIndex((line, index) => index > header && line.includes(closing));
  const stop = end < 0 ? lines.length : end;
  const isItem = (line: string) => /<item\b/.test(line);
  if (item.type === 'plural') {
    const quantity = new RegExp(`\\bquantity\\s*=\\s*["']${issue.subKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`);
    for (let index = header + 1; index < stop; index++) {
      if (isItem(lines[index]) && quantity.test(lines[index])) return index;
    }
    return header;
  }
  const position = Number(issue.subKey.replace(/[^0-9]/g, ''));
  let seen = 0;
  for (let index = header + 1; index < stop; index++) {
    if (!isItem(lines[index])) continue;
    seen += 1;
    if (seen === position) return index;
  }
  return header;
}

// The QA messages lead with the form they are about ("[one] ..." or "one: ..."). The preview puts
// the note under the very line it explains, so there the prefix is noise; everywhere else in the app
// (QA panel, editor, list rows) it is the only thing that says which form is wrong, so the messages
// themselves keep it and only the preview takes it off.
export function stripSubKeyPrefix(message: string, subKey: string | undefined): string {
  if (!subKey) return message;
  for (const prefix of [`[${subKey}] `, `${subKey}: `]) {
    if (message.startsWith(prefix)) return message.slice(prefix.length);
  }
  return message;
}
