import { saveFile } from '../storage/saveFile';
import {
  ResourceItem,
  SingleStringItem,
  PluralStringItem,
  ArrayStringItem,
  ArrayElementItem,
  TranslationProject,
  FilterStatus,
  SourceFilter,
} from '../../types';
import { isLockedItem } from '../items/translatable';
import { toEditorText } from '../newlines';

export interface ExportOptions {
  fallbackToSource: boolean; // If untranslated, use source string instead of skipping
  autoEscapeApostrophes: boolean; // Convert ' to \' and " to \" if explicitly requested
  includeComments: boolean; // Retain XML comments in exported file
  onlyMatchingFilter?: boolean; // Export only strings matching the current active filter
  keepLockedItems?: boolean; // A copy of the work rather than a language file: items the source locks stay in it
}

export const defaultExportOptions: ExportOptions = {
  fallbackToSource: true,
  autoEscapeApostrophes: false,
  includeComments: true,
  onlyMatchingFilter: false,
};

/**
 * The text written for one element of a string-array: its translation, or the source text when it has
 * none. An element always keeps its place in the list, so the app reading the file sees the same length
 * and the same order.
 */
// Projects are read back from storage as plain JSON without a schema check, so both fields are treated as
// possibly missing here even though the type declares them: a value that slipped through must not turn
// into the text "undefined" inside an exported item.
const arrayElementText = (el: ArrayElementItem): string => (el.target?.trim() ? el.target : el.source) ?? '';

const hasAnyTranslation = (arr: ArrayStringItem): boolean => arr.items.some((el) => Boolean(el.target?.trim()));

/**
 * Whether a string-array is left out of the export: it holds text, none of it is translated, and the
 * fallback is off. A list with no text at all (no elements, or only empty ones) is not untranslated
 * content, so it keeps its shape. Both export paths ask this one question, so they cannot drift apart.
 */
const shouldOmitArray = (arr: ArrayStringItem, fallbackToSource: boolean): boolean => {
  const hasAnyText = arr.items.some((el) => Boolean(arrayElementText(el).trim()));
  return !hasAnyTranslation(arr) && hasAnyText && !fallbackToSource;
};

/**
 * The <item> lines of a string-array. An array is a list: its length and the position of every element
 * belong to the app that reads the file, so each element is written and an untranslated one carries the
 * source text instead of being dropped, which would shift every element after it.
 */
const renderArrayItems = (arr: ArrayStringItem, itemIndent: string, options: ExportOptions): string[] =>
  arr.items.map((el) => {
    const fromSource = !el.target?.trim();
    const encoded = encodeAndroidXmlString(
      arrayElementText(el),
      options.autoEscapeApostrophes,
      el.source,
      fromSource,
      undefined,
      el.sourceQuoted
    );
    return `${itemIndent}<item>${encoded}</item>`;
  });

/**
 * Filters project items based on status filter, search query, and translation source filter.
 */
export function filterProjectItems(
  items: ResourceItem[],
  filterStatus: FilterStatus = 'all',
  searchQuery: string = '',
  sourceFilter: SourceFilter = 'all'
): ResourceItem[] {
  return items.filter((item) => {
    if (filterStatus !== 'all' && item.status !== filterStatus) {
      return false;
    }
    // A locked item is never waiting for translation, so the "untranslated" view must not offer it.
    if (filterStatus === 'untranslated' && isLockedItem(item)) {
      return false;
    }

    if (sourceFilter === 'ai') {
      if (item.status === 'untranslated' || item.translationSource !== 'ai') return false;
    } else if (sourceFilter === 'manual') {
      if (item.status === 'untranslated' || item.translationSource === 'ai') return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = (item.name || '').toLowerCase().includes(q);
      let matchContent = false;

      if (item.type === 'string') {
        const s = item as SingleStringItem;
        matchContent =
          (s.source || '').toLowerCase().includes(q) ||
          (s.target || '').toLowerCase().includes(q);
      } else if (item.type === 'plural') {
        const p = item as PluralStringItem;
        matchContent = (p.items || []).some(
          (pi) =>
            (pi.source || '').toLowerCase().includes(q) ||
            (pi.target || '').toLowerCase().includes(q)
        );
      } else if (item.type === 'array') {
        const a = item as ArrayStringItem;
        matchContent = (a.items || []).some(
          (ai) =>
            (ai.source || '').toLowerCase().includes(q) ||
            (ai.target || '').toLowerCase().includes(q)
        );
      }

      return matchName || matchContent;
    }

    return true;
  });
}

/**
 * Synchronizes target translation newline spacing, escape style, and outer quotes/whitespace
 * to be a 1-to-1 structural replica of the original English source string.
 */
export function syncTargetStructureWithSource(source: string, target: string): string {
  if (!target) return target;
  let res = target;

  // 1. Preserve double-escaped \\n if source exclusively uses \\n (e.g. info_labels: What:\\nRequest:\\n...)
  if (source.includes('\\\\n') && !/(?<!\\)\\n/.test(source)) {
    res = res.replace(/(?<!\\)\\n/g, '\\\\n');
  }

  // 2a. Every `\n` of the source sits right after a real line break in the raw XML (a formatting habit):
  //     write the translation the same way, one real line break before each `\n`.
  const tokensOnlyAfterRealBreak =
    /(?<!\\)\\n/.test(source.replace(/\r?\n\\n/g, '')) === false && /\r?\n\\n/.test(source);
  if (tokensOnlyAfterRealBreak) {
    res = res.replace(/\r?\n(?=\\n)/g, '').replace(/(?<!\\)\\n/g, '\n\\n');
  } else if (/\r?\n\\n/.test(source)) {
    // 2b. Mixed style: legacy repair below (remove_watched_popup_warning, no_appropriate_file_manager_message...)

    // First normalize any previously doubled \n\n\n\n or \n\n back to the multiline "\n\\n" pattern
    if (!/\r?\n\\n/.test(res)) {
      res = res.replace(/\\n\\n\\n\\n/g, '\n\\n\n\\n');
      res = res.replace(/\\n\\n/g, '\n\\n');
      // If source only has single "\n\\n" breaks (no empty "\n\\n\n\\n" line), convert remaining single \n to "\n\\n"
      if (!/\r?\n\\n\r?\n\\n/.test(source) && !/\r?\n\\n/.test(res)) {
        res = res.replace(/\\n/g, '\n\\n');
      }
    }
  } else {
    // Source does NOT have real-newline + \n on consecutive lines.
    // Repair any accidentally doubled \n\n\n\n or \n\n from earlier exports:
    const sourceHasQuadrupleN = source.includes('\\n\\n\\n\\n');
    const sourceHasDoubleN = source.includes('\\n\\n');
    const sourceHasSingleN = source.includes('\\n');

    if (!sourceHasQuadrupleN && res.includes('\\n\\n\\n\\n')) {
      if (sourceHasDoubleN && !/(?<!\\n)\\n(?!\\n)/.test(source)) {
        // Source only has \n\n breaks (e.g. restricted_video, import_network_expensive_warning)
        res = res.replace(/\\n\\n\\n\\n/g, '\\n\\n');
      } else if (sourceHasDoubleN && sourceHasSingleN) {
        // Source has both \n\n and \n (e.g. import_soundcloud_instructions)
        res = res.replace(/\\n\\n\\n\\n/g, '\\n\\n').replace(/(?<!\\n)\\n\\n(?!\\n)/g, (match) => {
          // Keep the first \n\n if it was originally \n\n\n\n, and convert subsequent \n\n to \n
          return match;
        });
        // Specifically if target had \n\n\n\n (1st break) and \n\n (subsequent breaks), halve all consecutive \n runs:
        res = target.replace(/(\\n)+/g, (run) => {
          const count = run.length / 2;
          const halved = Math.max(1, Math.floor(count / 2));
          return '\\n'.repeat(halved);
        });
      } else {
        res = res.replace(/\\n\\n\\n\\n/g, '\\n\\n');
      }
    } else if (!sourceHasDoubleN && sourceHasSingleN && res.includes('\\n\\n')) {
      // Source only has single \n (e.g. msg_popup_permission, downloads_storage_ask_summary)
      res = res.replace(/\\n\\n/g, '\\n');
    }

    // 2c. The source uses real line breaks only (no \n tokens at all): a target
    // stored in \n form (e.g. saved through the editor) is written back with real
    // breaks, so the export matches the source's style instead of mixing forms.
    if (!sourceHasSingleN && /\r?\n/.test(source)) {
      res = res.replace(/(?<!\\)\\n/g, '\n');
    }
  }

  // 3. Preserve leading/trailing single space if present in source (e.g. need_login_hint, app_description_new).
  // A space that only sits at the end of the file's own pretty printing is layout, not content.
  const sourceKeepsLeadSpace = source.startsWith(' ') && !/^[ \t]*(\r?\n|\\n)/.test(source);
  const sourceKeepsTrailSpace = source.endsWith(' ') && !/(\r?\n|\\n)[ \t]*$/.test(source);
  if (sourceKeepsLeadSpace && !res.startsWith(' ')) {
    res = ' ' + res;
  }
  if (sourceKeepsTrailSpace && !res.endsWith(' ')) {
    res = res + ' ';
  }

  // 4. Preserve outer unescaped double-quotes if source is wrapped in "..." (e.g. preferred_player_fetcher_notification_message)
  if (
    source.length >= 2 &&
    source.startsWith('"') &&
    source.endsWith('"') &&
    !source.startsWith('\\"')
  ) {
    const stripped = res.replace(/^\\?"|\\?"$/g, '');
    res = `"${stripped}"`;
  }

  return res;
}

/** Inline markup Android renders inside a string resource; every other tag-shaped run is text. */
const INLINE_TAGS: ReadonlySet<string> = new Set(['b', 'i', 'u', 'a', 'small', 'sub', 'sup', 'font']);

/**
 * Tags that stay tags in the exported file. The inline ones Android renders, plus `xliff:g`, which is not
 * markup the reader sees but a placeholder the build replaces: escaping it writes the tag itself into the app.
 */
const KEPT_TAGS: ReadonlySet<string> = new Set([...INLINE_TAGS, 'xliff:g']);

/** The namespace `xliff:g` needs on `<resources>`, or the file will not compile. */
const XLIFF_NAMESPACE = 'xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2"';

/**
 * One tag-shaped run: an opening tag whose attributes are all quoted, or a closing tag with none.
 * Group 1 is the closing slash, 2 the name as written, 3 the attributes, 4 a self-closing slash.
 * Whitespace is XML's own four characters, so a tag written with any other space is text, not markup.
 */
const TAG_SHAPE =
  /<(\/?)([a-z][a-z0-9]*(?::[a-z][a-z0-9]*)?)((?:[ \t\r\n]+[\w:-]+[ \t\r\n]*=[ \t\r\n]*(?:"[^"<]*"|'[^'<]*'))*)[ \t\r\n]*(\/?)>/gi;

/** A CDATA section is literal XML: it is lifted out and put back untouched after the rest is escaped. */
const CDATA_BLOCK = /<!\[CDATA\[[\s\S]*?\]\]>/g;

/** True for a code point XML allows in a document, which a numeric character reference has to name. */
function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

/** A value that is exactly one of these is a directive Android understands on purpose, never text. */
const ANDROID_REFERENCE_DIRECTIVES: ReadonlySet<string> = new Set(['@null', '@empty']);

/** A private-use character the text does not use, to stand in for a CDATA section while the rest is escaped. */
function markerFor(text: string): string | null {
  for (let code = 0xe000; code <= 0xe00f; code++) {
    const candidate = String.fromCharCode(code);
    if (!text.includes(candidate)) return candidate;
  }
  return null;
}

/**
 * Escapes every `<` that does not belong to a tag that has to survive: a name outside that list,
 * an opening tag with no closing tag, or a closing tag that does not match the tag still open. `<string>`
 * and `</string>` are text inside a translation, and leaving their `<` raw is what used to make the whole
 * exported file invalid.
 *
 * Reports whether an inline tag survived, which is what decides how `>` is written.
 */
function escapeMarkup(text: string): { text: string; hasInlineTag: boolean } {
  const tokens: { text: string; keep: boolean }[] = [];
  const open: { name: string; token: { text: string; keep: boolean } }[] = [];
  const pushText = (slice: string) => tokens.push({ text: slice.replace(/</g, '&lt;'), keep: false });

  let last = 0;
  for (const match of text.matchAll(TAG_SHAPE)) {
    const at = match.index ?? 0;
    pushText(text.slice(last, at));
    last = at + match[0].length;

    // The name is kept as written: `<B>x</b>` is not a pair.
    const name = match[2];
    const selfClosing = match[4] === '/';
    const escapeTag = () => tokens.push({ text: `&lt;${match[0].slice(1)}`, keep: false });

    if (match[1] === '/') {
      const top = open[open.length - 1];
      // An end tag carries no attributes, so one written with them is text.
      if (!selfClosing && match[3] === '' && top?.name === name) {
        open.pop();
        tokens.push({ text: match[0], keep: true });
      } else {
        escapeTag();
      }
      continue;
    }
    if (!KEPT_TAGS.has(name.toLowerCase())) {
      escapeTag();
      continue;
    }
    const token = { text: match[0], keep: true };
    tokens.push(token);
    if (!selfClosing) open.push({ name, token });
  }
  pushText(text.slice(last));

  // A tag left open at the end would leave the element open and break the file: escape it too.
  for (const { token } of open) {
    token.text = `&lt;${token.text.slice(1)}`;
    token.keep = false;
  }

  return { text: tokens.map((token) => token.text).join(''), hasInlineTag: tokens.some((token) => token.keep) };
}

/**
 * Which line of the source each line of the translation came from, matched by the text the two share. A line
 * the translator added matches nothing, so the breaks on either side of it are the translator's. A translation
 * whose lines are all its own matches nothing either, which is the case the positional rule still answers.
 * Both sides are a handful of lines, so the plain quadratic alignment is enough.
 */
function alignLinesByContent(sourceLines: string[], targetLines: string[]): number[] {
  const src = sourceLines.map((line) => line.trim());
  const tgt = targetLines.map((line) => line.trim());
  const score: number[][] = Array.from({ length: src.length + 1 }, () =>
    new Array<number>(tgt.length + 1).fill(0)
  );
  for (let i = src.length - 1; i >= 0; i--) {
    for (let j = tgt.length - 1; j >= 0; j--) {
      score[i][j] =
        src[i] !== '' && src[i] === tgt[j]
          ? score[i + 1][j + 1] + 1
          : Math.max(score[i + 1][j], score[i][j + 1]);
    }
  }
  const matched = new Array<number>(tgt.length).fill(-1);
  let i = 0;
  let j = 0;
  while (i < src.length && j < tgt.length) {
    if (src[i] !== '' && src[i] === tgt[j]) {
      matched[j] = i;
      i++;
      j++;
    } else if (score[i + 1][j] >= score[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return matched;
}

/**
 * The whitespace aapt2 would lose, written the way it keeps it, for the part of it the source does not have.
 *
 * aapt2 trims a value that is not quoted and collapses every run of spaces inside it, so a line break, an edge
 * space or a double space written by the translator reaches `resources.arsc` as a single space or not at all.
 * But a value also carries the source's own layout: a pretty-printed block whose line breaks are indentation.
 * Those collapse in the source today and must keep collapsing, or the translation would gain line breaks the
 * source never had. So the two are lined up first - the blank lines at both ends, then the breaks between them -
 * and only the breaks the source has no counterpart for become `\n`, only the extra spaces are quoted.
 */
function encodeWhitespace(value: string, source: string | undefined, wasQuoted?: boolean): string {
  const { lines, breaks } = splitBreaks(value);
  const sourceLines = (source ? toEditorText(source) : '').split('\n');
  const blank = (line: string) => line.trim() === '';
  const leadingBlanks = (ls: string[]) => {
    let n = 0;
    while (n < ls.length - 1 && blank(ls[n])) n++;
    return n;
  };
  const trailingBlanks = (ls: string[]) => {
    let n = 0;
    while (n < ls.length - 1 && blank(ls[ls.length - 1 - n])) n++;
    return n;
  };
  const sourceLead = leadingBlanks(sourceLines);
  const sourceTrail = trailingBlanks(sourceLines);
  const sourceInterior = Math.max(0, sourceLines.length - 1 - sourceLead - sourceTrail);
  const lead = leadingBlanks(lines);
  const trail = trailingBlanks(lines);
  const interior = Math.max(0, lines.length - 1 - lead - trail);
  const keepInterior = Math.min(interior, sourceInterior);
  const keepLead = Math.min(lead, sourceLead);
  const keepTrail = Math.min(trail, sourceTrail);
  // A pretty-printed block indents the line after each of its own breaks. When the source does that, the
  // indentation is what marks a formatting line inside the block, so a break the translator added between two
  // indented lines is the one that becomes `\n` - the break after it, which starts an indented line, does not.
  // A pretty-printed block is written one branch or one brace per line. Those lines are layout in every
  // language - the Arabic plural categories the source does not have are still branch lines - so they are what
  // marks a formatting line when the translation has more lines than the source.
  const layoutLine = (line: string | undefined) => /^[ \t]*(?:=?[\p{L}\p{N}_]+\s*\{|\{|\})/u.test(line ?? '');
  const blockLike =
    sourceLines.slice(sourceLead + 1, sourceLines.length - sourceTrail).some(layoutLine) ||
    lines.slice(lead + 1, lines.length - trail).some(layoutLine);

  // A translation with more lines than its source: the breaks that belong to the source's own layout are the
  // ones right before a line the source has as well. Matching the lines by their text puts the source's break
  // back where it sits even when the translator added a line above it, which counting from the top cannot do.
  // When no line matches - a translation whose every line is its own - the source's own breaks are the first
  // ones it has, which is what the position rule says.
  const plainLayoutBreaks = new Set<number>();
  if (!blockLike && interior > sourceInterior) {
    const sourceInteriorLines = sourceLines.slice(sourceLead + 1, sourceLines.length - sourceTrail);
    const targetInteriorLines = lines.slice(lead + 1, lines.length - trail);
    const matched = alignLinesByContent(sourceInteriorLines, targetInteriorLines);
    if (matched.some((line) => line >= 0)) {
      for (let k = 0; k < targetInteriorLines.length; k++) {
        if (matched[k] >= 0) plainLayoutBreaks.add(lead + k);
      }
    } else {
      for (let k = 0; k < keepInterior; k++) plainLayoutBreaks.add(lead + k);
    }
  }

  let leadSeen = 0;
  let trailSeen = 0;
  let out = lines[0];
  for (let i = 0; i < breaks.length; i++) {
    const b = breaks[i];
    // A `\n` already in the text is an escape: it stays one.
    let keep = b.token;
    if (!b.token) {
      if (i < lead) keep = leadSeen++ < keepLead;
      else if (i >= breaks.length - trail) keep = trailSeen++ < keepTrail;
      // A translation with no more lines than the source kept the source's layout: nothing to escape. More
      // lines than the source means the translator added one, and only a line that is not a branch or a brace
      // can be it.
      else if (interior <= sourceInterior) keep = true;
      else if (blockLike) keep = layoutLine(lines[i + 1]);
      else keep = plainLayoutBreaks.has(i);
    }
    out += (keep ? b.text : '\\n') + lines[i + 1];
  }
  // A real tab is the same story as a break: the ones the source has are its indentation.
  const sourceTabs = (source?.match(/\t/g) ?? []).length;
  let tabs = 0;
  out = out.replace(/\t/g, () => (++tabs <= sourceTabs ? '\t' : '\\t'));

  // A run of spaces that opens a line, where the source has no such line, is content the translator typed: it
  // has to survive aapt2, which collapses it together with the break before it. A break that is the source's
  // layout becomes the space it stands for, so the run is written next to it and the value is quoted as a
  // whole - the shape the reader decodes, so a re-import gives the same text back.
  const sourceIndented = (source ?? '')
    .split('\n')
    .slice(1)
    .some((line) => /^ {2,}/.test(line));
  let runAfterBreak = false;
  if (!wasQuoted && !sourceIndented) {
    if (/\r?\n[ \t]{2,}/.test(out)) {
      out = out.replace(/(\r?\n)([ \t]{2,})/g, ' $2');
      runAfterBreak = true;
    } else if (/\\n[ \t]{2,}/.test(out)) {
      // The break here is the translator's own escape: it stays a break, and only the run needs the quotes.
      runAfterBreak = true;
    }
  }

  return quoteWhenNeeded(out, source, { wasQuoted, keepRun: runAfterBreak });
}

/**
 * Wraps a value in the quotes that stop aapt2 from trimming its spaces and from reading an apostrophe as the
 * start of an escape. The source's own spaces are counted first, so a run the file already has is left alone.
 */
function quoteWhenNeeded(
  value: string,
  source: string | undefined,
  options?: { sourceValue?: boolean; wasQuoted?: boolean; keepRun?: boolean }
): string {
  // A value the file (or the sync) already wrote inside quotes keeps them: re-quoting would change its text.
  const alreadyQuoted = /^"(?:[^"\\]|\\.)*"$/.test(value);
  // An apostrophe outside quotes has to be escaped or quoted: aapt2 refuses the build over it. An edge space is
  // content unless it is the indentation after the value's own line break, and aapt2 trims it away unquoted.
  const apostrophe = /(^|[^\\])'/.test(value);
  const needsQuotes = options?.sourceValue
    ? // A source value is written back as the file has it: quoted when it was quoted, and quoted when aapt2
      // would otherwise refuse it. Its spaces are the file's own, so they alone never add quotes.
      Boolean(options.wasQuoted) || apostrophe
    : Boolean(options?.wasQuoted) ||
      Boolean(options?.keepRun) ||
      apostrophe ||
      /^[ \t]/.test(value) ||
      (/[ \t]$/.test(value) && !/(\\n|\r?\n)[ \t]*$/.test(value)) ||
      (() => {
        const inherited = midLineSpaceRuns(source ?? '');
        return midLineSpaceRuns(value).some((run) => !inherited.includes(run));
      })();
  // A raw quote is what aapt2 reads as the end of the value, so it is escaped wherever it is text: inside the
  // quotes this adds, in a value whose source quoting was decoded away (every quote left in it is text), in one
  // the file already quoted, and in a translation whose source has no quote of its own - the translator wrote
  // that quote to be seen, and an unescaped one is what aapt2 reads as the end of the value. A quote inside an
  // inline tag belongs to the tag, so it stays as written, and a value whose source kept its quotes as
  // delimiters (`"abc"` inside a formatted line) keeps that style. A source value is never re-escaped: it is
  // the file's own text.
  // A tag's own attribute quotes are the tag's, not the file's way of quoting the value: `" <a href="u">here</a>"`
  // has no quote of its own to copy, so a quote the translator wrote is still the translator's.
  const outsideTags = (text: string) => text.replace(/<[^<>]*>/g, '');
  const sourceHasRawQuote = /(^|[^\\])"/.test(outsideTags(source ?? ''));
  const translatorQuote =
    !options?.sourceValue && !alreadyQuoted && !sourceHasRawQuote && /(^|[^\\])"/.test(outsideTags(value));
  const escapesQuotes = Boolean(options?.wasQuoted) || translatorQuote || (needsQuotes && !alreadyQuoted);
  let out = escapesQuotes
    ? value
        .split(/(<[^<>]*>)/g)
        .map((part, index) =>
          index % 2 === 1
            ? part
            : part.replace(/(\\*)"/g, (run, backslashes: string) => (backslashes.length % 2 === 1 ? run : `${backslashes}\\"`))
        )
        .join('')
    : value;
  // A trailing odd run of backslashes escapes whatever follows it, and at the end of the value there is
  // nothing to escape: aapt2 drops it, and `c:\` reaches the app as `c:`. One more backslash closes the run.
  const closeTrailingRun = (text: string) => {
    const run = text.match(/\\+$/)?.[0].length ?? 0;
    return run % 2 === 1 ? `${text}\\` : text;
  };
  if (!needsQuotes) return closeTrailingRun(out);
  if (alreadyQuoted) return closeTrailingRun(out);

  // Inside the quotes aapt2 keeps every space and break, the file's own layout included. That layout is
  // flattened to single spaces first, so the quoted value carries the text and not the pretty printing - but a
  // source value the file itself quoted is written back as it is, breaks included.
  const keepLayout = Boolean(options?.wasQuoted) || Boolean(options?.keepRun);
  if (!keepLayout && /\\n|\r?\n/.test(out)) {
    const startsWithBreak = /^[ \t]*(\\n|\r?\n)/.test(out);
    const endsWithBreak = /(\\n|\r?\n)[ \t]*$/.test(out);
    out = out.replace(/[ \t]*(\\n|\r?\n)[ \t]*/g, (_all, br: string) => (br === '\\n' ? '\\n' : ' '));
    // The space a collapsed break leaves at an end is layout too, unless the source keeps a real space there
    // (an edge space of its own, not the indentation after its own break).
    const sourceKeepsLead = /^[ \t]/.test(source ?? '') && !/^[ \t]*(\\n|\r?\n)/.test(source ?? '');
    const sourceKeepsTrail = /[ \t]$/.test(source ?? '') && !/(\\n|\r?\n)[ \t]*$/.test(source ?? '');
    if (startsWithBreak && !sourceKeepsLead) out = out.replace(/^ +/, '');
    if (endsWithBreak && !sourceKeepsTrail) out = out.replace(/ +$/, '');
  }
  // An odd run of backslashes at the end would escape the closing quote instead of standing for itself.
  return `"${closeTrailingRun(out)}"`;
}

/**
 * The runs of two or more spaces inside a line, each with the characters on either side of it. A run a line
 * starts with is the file's indentation, not a run the reader would see, so it is left out. Comparing the
 * characters around the run is what tells a run the source already had from one the translator added.
 */
function midLineSpaceRuns(text: string): string[] {
  const runs: string[] = [];
  const editor = toEditorText(text);
  for (const match of editor.matchAll(/(?<=\S) {2,}(?=\S)/g)) {
    const at = match.index ?? 0;
    runs.push(`${editor[at - 1]}|${editor[at + match[0].length]}`);
  }
  return runs;
}

/**
 * A value cut at every break the export can carry: the `\n` the text already holds, and the real line breaks.
 * A real break written right before a `\n` is the raw file's pretty printing - it does not start a line - so it
 * stays inside the line's own text and is never touched.
 */
function splitBreaks(value: string): { lines: string[]; breaks: { text: string; token: boolean }[] } {
  const lines: string[] = [];
  const breaks: { text: string; token: boolean }[] = [];
  const found = [...value.matchAll(/(?<!\\)\\n|\r\n|\r|\n/g)];
  let last = 0;
  for (let i = 0; i < found.length; i++) {
    const match = found[i];
    const at = match.index ?? 0;
    const token = match[0] === '\\n';
    const next = found[i + 1];
    if (!token && next?.index === at + match[0].length && next[0] === '\\n') continue;
    lines.push(value.slice(last, at));
    breaks.push({ text: match[0], token });
    last = at + match[0].length;
  }
  lines.push(value.slice(last));
  return { lines, breaks };
}

/**
 * Encodes text for Android strings.xml: XML markup, and the whitespace aapt2 would otherwise trim or collapse.
 *
 * `sourceText` marks text taken from the source file rather than from a translation. A source value is
 * written back exactly as it was, so a reference it already holds (`@string/other`, `?attr/x`) stays a
 * reference: only a translation is turned into literal text.
 */
export function encodeAndroidXmlString(
  text: string,
  autoEscapeApostrophes: boolean = false,
  sourceReference?: string,
  sourceText: boolean = false,
  // The source text the layout is compared with when `sourceReference` is not the source's own inner text.
  layoutSource?: string,
  // A source value the file wrote inside quotes: Android drops them, so the export puts them back.
  sourceQuoted?: boolean
): string {
  if (!text) return '';

  let result = sourceReference ? syncTargetStructureWithSource(sourceReference, text) : text;

  // CDATA sections are literal XML: never entity-encode their content (<![CDATA[ ... ]]> stays intact).
  // Each one is lifted out first, so a tag can span it and the rest of the text is escaped in one pass.
  // The stand-in is a character the text does not contain; if every one is taken (not real text), the
  // sections stay where they are and are escaped with the rest, which keeps the file valid.
  const marker = markerFor(result);
  const cdata: string[] = [];
  let body = marker
    ? result.replace(CDATA_BLOCK, (block) => {
        cdata.push(block);
        return `${marker}${cdata.length - 1}${marker}`;
      })
    : result;

  // Handle ampersands that are not already XML entities
  body = body.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
  // A < stays raw only for an inline tag Android renders
  const escaped = escapeMarkup(body);
  // If sourceReference used &gt; (or text has > outside HTML tags), encode > as &gt;
  result = escaped.hasInlineTag ? escaped.text : escaped.text.replace(/>/g, '&gt;');
  // XML forbids `]]>` in character data, and a numeric reference to a character XML cannot hold breaks the
  // file just as badly: both are escaped, so the exported file always parses.
  result = result.replace(/\]\]>/g, ']]&gt;').replace(/&#(x[0-9a-fA-F]+|[0-9]+);/g, (reference, digits: string) => {
    const code = digits[0].toLowerCase() === 'x' ? parseInt(digits.slice(1), 16) : parseInt(digits, 10);
    return isXmlChar(code) ? reference : `&amp;${reference.slice(1)}`;
  });
  if (marker) {
    result = result.replace(
      new RegExp(`${marker}(\\d+)${marker}`, 'g'),
      (_slot, index: string) => cdata[Number(index)]
    );
  }
  // XML cannot hold most control characters, a lone surrogate, or U+FFFE and U+FFFF anywhere, not even in
  // CDATA: dropping them keeps the file valid. The u flag reads a real surrogate pair as one code point, so
  // an emoji survives.
  // eslint-disable-next-line no-control-regex
  result = result.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu, '');

  // Only auto-escape apostrophes/quotes if explicitly enabled by user in Export Options
  if (autoEscapeApostrophes) {
    result = result.replace(/(?<!\\)'/g, "\\'");
    result = result.replace(/(?<!\\)"/g, '\\"');
  }

  // A translation whose first visible character is @ or ? is a resource or theme reference to Android,
  // not text: one backslash before that character keeps it literal. Leading whitespace does not save it -
  // aapt2 trims it off a value with no spans, so " @x" reaches the parser as "@x" - which is why the
  // backslash goes after the whitespace rather than at the very start. The two directives that are meant
  // as directives stay untouched, and a value taken from the source file is never touched: it is already
  // what the app reads today.
  if (!sourceText && !ANDROID_REFERENCE_DIRECTIVES.has(result.trim())) {
    const lead = result.match(/^[ \t\r\n]*/)?.[0] ?? '';
    const rest = result.slice(lead.length);
    if (/^[@?]/.test(rest)) result = `${lead}\\${rest}`;
  }

  // A translation's line breaks and edge or repeated spaces are what aapt2 trims away; a source value is
  // written back exactly as the file had it, a CDATA section is literal XML that quoting would break, and a
  // reference or a directive (`@string/x`, `?attr/x`, `@null`) would stop being one the moment it is quoted.
  if (!result.includes('<![CDATA[') && !/^\s*[@?]/.test(result)) {
    // A source value keeps its own line breaks - it is written back as the file has it - but its spaces and an
    // apostrophe still have to survive aapt2, which trims and refuses them the same way.
    result = sourceText
      ? quoteWhenNeeded(result, undefined, { sourceValue: true, wasQuoted: sourceQuoted })
      : encodeWhitespace(result, layoutSource ?? sourceReference, sourceQuoted);
  }

  return result;
}

/**
 * True when the active filter leaves nothing but untranslated strings. That export has to carry the
 * source text: skipping every item would write an empty file.
 */
export function isFallbackForcedByFilter(items: ResourceItem[], options: ExportOptions): boolean {
  return (
    Boolean(options.onlyMatchingFilter) &&
    items.length > 0 &&
    items.every((i) => i.status === 'untranslated')
  );
}

/** The fallback that actually runs: the option itself, or the filter forcing it on. */
export function resolveEffectiveFallback(items: ResourceItem[], options: ExportOptions): boolean {
  return options.fallbackToSource || isFallbackForcedByFilter(items, options);
}

/**
 * Generates an Android strings.xml content string as a 1-to-1 replica of the original English XML
 */
export function generateAndroidXml(
  items: ResourceItem[],
  options: ExportOptions = defaultExportOptions,
  project?: Pick<
    TranslationProject,
    'rawSourceXml' | 'resourcesAttributes' | 'indentStyle' | 'itemIndentStyle' | 'items'
  > &
    // The exporter needs both languages to know whether it is writing a language file. Callers that do not
    // pass them are treated as writing one, which is the safe side.
    Partial<Pick<TranslationProject, 'sourceLang' | 'targetLang'>>
): string {
  // Build lookup map of items by type + name
  const itemMap = new Map<string, ResourceItem>();
  for (const item of items) {
    itemMap.set(`${item.type}:${item.name}`, item);
  }

  // Detect if this is a PipePipe / NewPipe style file (which has tools:ignore="MissingTranslation" and 0-space indent)
  const sourceItemsForDetection = project?.items || items;
  const isPipePipeStyle = sourceItemsForDetection.some(
    (i) => i.name === 'peertube_instance_url_title' || i.name === 'notification_channel_name'
  );

  const indent =
    project?.indentStyle !== undefined
      ? project.indentStyle
      : isPipePipeStyle
        ? ''
        : '    ';

  const itemIndent =
    project?.itemIndentStyle !== undefined
      ? project.itemIndentStyle
      : isPipePipeStyle
        ? ''
        : '        ';

  const resourcesAttrs =
    project?.resourcesAttributes !== undefined
      ? project.resourcesAttributes
      : isPipePipeStyle
        ? 'tools:ignore="MissingTranslation" xmlns:tools="http://schemas.android.com/tools"'
        : '';

  // `xliff:g` is a tag the build reads, so the namespace it needs has to be declared. A rebuilt file does not
  // inherit the source's own `<resources>` attributes, so the namespace is added when a value uses the tag.
  const usesXliff = items.some((item) =>
    item.type === 'string'
      ? /<xliff:/i.test(`${item.target ?? ''}${item.source ?? ''}`)
      : item.items.some((x) => /<xliff:/i.test(`${x.target ?? ''}${x.source ?? ''}`))
  );
  const resourcesAttrsWithXliff =
    usesXliff && !resourcesAttrs.includes('xmlns:xliff')
      ? `${resourcesAttrs}${resourcesAttrs ? ' ' : ''}${XLIFF_NAMESPACE}`
      : resourcesAttrs;

  const isPartialSubset = Boolean(
    options.onlyMatchingFilter ||
      (project?.items && items.length !== project.items.length)
  );

  // An item the source marks translatable="false" is never translated and must not appear in a language
  // file. Only when the target really is another language: exporting the source language keeps the file
  // as it is. An unknown source language counts as different, which is the safe side for a translation file.
  const targetIsOtherLanguage =
    !project?.sourceLang ||
    !project?.targetLang ||
    project.sourceLang.toLowerCase() !== project.targetLang.toLowerCase();
  // A copy of the work (the banner's save-a-copy) is not a language file, so its locked items stay in it.
  const dropLocked = (item: ResourceItem): boolean =>
    !options.keepLockedItems && targetIsOtherLanguage && isLockedItem(item);

  // If rawSourceXml is available, comments are included, and we are exporting all items, perform 1-to-1 in-place replacement on rawSourceXml
  // In-place replacement needs every resource tag to start its own line; compact one-line files are rebuilt instead
  const rawTagLines = project?.rawSourceXml
    ? (project.rawSourceXml.match(/^[ \t]*<(?:string|plurals|string-array)\s/gm) || []).length
    : 0;
  const rawIsLineBased = rawTagLines >= items.length;

  if (project?.rawSourceXml && options.includeComments && !isPartialSubset && rawIsLineBased) {
    let output = project.rawSourceXml;

    // An entry the export leaves out takes the comment above it with it: the tag replacers below can only
    // drop the tag line itself, which would leave the comment describing nothing. Two entries are left out
    // here: a locked item, and a repeat of a name the project already keeps (it keeps the first one, so the
    // file must not carry the others — a repeated resource name is what the platform's own tooling rejects).
    // The comment body never crosses a `-->`, so a comment that shares its line with something else cannot
    // drag the lines below it into the match: that would delete strings that are translatable.
    const firstOfName = new Set<string>();
    output = output.replace(
      /((?:^[ \t]*<!--(?:(?!-->)[\s\S])*-->[ \t]*\r?\n)*)(^[ \t]*<(string|plurals|string-array)\s[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*?(?:\/>[ \t]*\r?\n?|>[\s\S]*?<\/\3>[ \t]*\r?\n?))/gm,
      (fullMatch, comments, block, tagName, name) => {
        const item =
          itemMap.get(`string:${name}`) ?? itemMap.get(`plural:${name}`) ?? itemMap.get(`array:${name}`);
        const key = `${tagName}:${name}`;
        const repeat = firstOfName.has(key);
        firstOfName.add(key);
        return repeat || (item && dropLocked(item)) ? '' : fullMatch;
      }
    );

    // 0. Self-closing <string name="..." /> (an empty string): a translation expands it into a normal tag
    output = output.replace(
      /(^[ \t]*<string\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*?)\s*\/>([ \t]*\r?\n?)/gm,
      (fullMatch, openTagStart, name, tail) => {
        const item = itemMap.get(`string:${name}`) as SingleStringItem | undefined;
        if (!item) return fullMatch;
        if (dropLocked(item)) return ''; // locked: never in a language file
        if (!item.target || !item.target.trim()) {
          return options.fallbackToSource ? fullMatch : ''; // untranslated: stays as it is (or is left out)
        }
        return `${openTagStart}>${encodeAndroidXmlString(item.target, options.autoEscapeApostrophes, undefined, false, item.source)}</string>${tail}`;
      }
    );

    // 1. Replace <string name="...">...</string>
    output = output.replace(
      /(^[ \t]*<string\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*(?<!\/)>)([\s\S]*?)(<\/string>[ \t]*\r?\n?)/gm,
      (fullMatch, openTag, name, rawOriginalInner, closeTag) => {
        const item = itemMap.get(`string:${name}`) as SingleStringItem | undefined;
        if (!item) return fullMatch;
        if (dropLocked(item)) return '';

        const hasTranslation = Boolean(item.target && item.target.trim().length > 0);
        if (!hasTranslation) {
          if (!options.fallbackToSource) {
            return ''; // Omit untranslated string
          }
          // Return 100% untouched original XML line(s) for untranslated string
          return fullMatch;
        }

        const encoded = encodeAndroidXmlString(
          item.target,
          options.autoEscapeApostrophes,
          item.sourceQuoted ? item.source : rawOriginalInner,
          false,
          undefined,
          item.sourceQuoted
        );
        return `${openTag}${encoded}${closeTag}`;
      }
    );

    // 2. Replace <plurals name="...">...</plurals>
    output = output.replace(
      /(^[ \t]*<plurals\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*(?<!\/)>\r?\n)([\s\S]*?)(^[ \t]*<\/plurals>[ \t]*\r?\n?)/gm,
      (fullMatch, openTag, name, innerBlock, closeTag) => {
        const plural = itemMap.get(`plural:${name}`) as PluralStringItem | undefined;
        if (!plural) return fullMatch;
        if (dropLocked(plural)) return '';

        const anyTranslated = plural.items.some((q) => q.target && q.target.trim().length > 0);
        if (!anyTranslated) {
          if (!options.fallbackToSource) {
            return '';
          }
          return fullMatch;
        }

        // Detect exact <item> indentation inside this <plurals> block
        const localIndentMatch = innerBlock.match(/^[ \t]*(?=<item\b)/m);
        const localItemIndent = localIndentMatch ? localIndentMatch[0] : itemIndent;

        const childLines: string[] = [];
        for (const q of plural.items) {
          let val = q.target;
          let fromSource = false;
          if (!val || !val.trim()) {
            if (!options.fallbackToSource) continue;
            val = q.source;
            fromSource = true;
          }
          const encoded = encodeAndroidXmlString(
            val,
            options.autoEscapeApostrophes,
            q.source,
            fromSource,
            undefined,
            q.sourceQuoted
          );
          childLines.push(`${localItemIndent}<item quantity="${q.quantity}">${encoded}</item>`);
        }

        if (childLines.length === 0) return '';
        return `${openTag}${childLines.join('\n')}\n${closeTag}`;
      }
    );

    // 3. Replace <string-array name="...">...</string-array>
    output = output.replace(
      /(^[ \t]*<string-array\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*(?<!\/)>\r?\n)([\s\S]*?)(^[ \t]*<\/string-array>[ \t]*\r?\n?)/gm,
      (fullMatch, openTag, name, innerBlock, closeTag) => {
        const arr = itemMap.get(`array:${name}`) as ArrayStringItem | undefined;
        if (!arr) return fullMatch;
        if (dropLocked(arr)) return '';

        // The in-place path only runs for a full export (see the !isPartialSubset guard above), so the
        // fallback here is the one the user set.
        if (shouldOmitArray(arr, options.fallbackToSource)) return '';
        // Nothing translated: an array with no text at all (no elements, or only empty ones) keeps its
        // shape, and with the fallback on the block is already right in the file. Both stay byte for
        // byte rather than being rebuilt.
        if (!hasAnyTranslation(arr)) return fullMatch;

        const localIndentMatch = innerBlock.match(/^[ \t]*(?=<item\b)/m);
        const localItemIndent = localIndentMatch ? localIndentMatch[0] : itemIndent;

        const childLines = renderArrayItems(arr, localItemIndent, options);
        return `${openTag}${childLines.join('\n')}\n${closeTag}`;
      }
    );

    return output;
  }

  // Fallback builder when rawSourceXml is not stored on the project
  const openResourcesTag = resourcesAttrsWithXliff
    ? `<resources ${resourcesAttrsWithXliff}>`
    : '<resources>';
  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    openResourcesTag,
  ];

  for (const item of items) {
    // A locked item never reaches a language file, its comments included.
    if (dropLocked(item)) continue;
    const translatableAttr = item.translatable === false ? ' translatable="false"' : '';
    const formattedAttr = item.formatted === false ? ' formatted="false"' : '';

    // Output preceding comments preserving exact comment spacing
    if (options.includeComments) {
      if (item.rawComments && item.rawComments.length > 0) {
        for (const rc of item.rawComments) {
          lines.push(`${indent}<!--${rc}-->`);
        }
      } else if (item.comment) {
        const commentLines = item.comment.split('\n');
        for (const cl of commentLines) {
          const trimmed = cl.trim();
          // Preserve exact known comments from PipePipe XML
          if (trimmed.startsWith("Zero don't get selected")) {
            lines.push(`${indent}<!--${trimmed}-->`);
          } else if (trimmed === 'Seekbar Preview Thumbnail') {
            lines.push(`${indent}<!-- Seekbar Preview Thumbnail-->`);
          } else if (trimmed === 'Limit mobile data usage') {
            lines.push(`${indent}<!-- GDPR dialog -->`);
            lines.push(`${indent}<!-- Limit mobile data usage  -->`);
          } else {
            lines.push(`${indent}<!-- ${trimmed} -->`);
          }
        }
      }
    }

  const effectiveFallbackToSource = resolveEffectiveFallback(items, options);

  if (item.type === 'string') {
      const single = item as SingleStringItem;
      const hasTranslation = Boolean(single.target && single.target.trim().length > 0);

      if (!hasTranslation) {
        if (!effectiveFallbackToSource) {
          continue;
        }
        const rawSource =
          single.rawSourceInner ??
          encodeAndroidXmlString(single.source, false, undefined, true, undefined, single.sourceQuoted);
        lines.push(`${indent}<string name="${single.name}"${translatableAttr}${formattedAttr}>${rawSource}</string>`);
      } else {
        const encoded = encodeAndroidXmlString(
          single.target,
          options.autoEscapeApostrophes,
          single.source,
          false,
          undefined,
          single.sourceQuoted
        );
        lines.push(`${indent}<string name="${single.name}"${translatableAttr}${formattedAttr}>${encoded}</string>`);
      }
    } else if (item.type === 'plural') {
      const plural = item as PluralStringItem;
      const childLines: string[] = [];

      for (const q of plural.items) {
        let val = q.target;
        let fromSource = false;
        if (!val || !val.trim()) {
          if (!effectiveFallbackToSource) continue;
          val = q.source;
          fromSource = true;
        }
        const encoded = encodeAndroidXmlString(
          val,
          options.autoEscapeApostrophes,
          q.source,
          fromSource,
          undefined,
          q.sourceQuoted
        );
        childLines.push(`${itemIndent}<item quantity="${q.quantity}">${encoded}</item>`);
      }

      if (childLines.length > 0) {
        lines.push(`${indent}<plurals name="${plural.name}"${translatableAttr}${formattedAttr}>`);
        lines.push(...childLines);
        lines.push(`${indent}</plurals>`);
      }
    } else if (item.type === 'array') {
      const arr = item as ArrayStringItem;
      // Same rule as the raw-file path, with the fallback this path actually uses: it is also forced on
      // when every exported string is untranslated, which the in-place path never sees.
      if (shouldOmitArray(arr, effectiveFallbackToSource)) continue;
      const childLines = renderArrayItems(arr, itemIndent, options);

      lines.push(`${indent}<string-array name="${arr.name}"${translatableAttr}${formattedAttr}>`);
      lines.push(...childLines);
      lines.push(`${indent}</string-array>`);
    }
  }

  lines.push('</resources>');
  return lines.join('\n');
}

/**
 * Triggers browser download of generated strings.xml
 */
export function downloadXmlFile(xmlContent: string, fileName: string = 'strings.xml'): Promise<void> {
  return saveFile(new Blob([xmlContent], { type: 'application/xml;charset=utf-8;' }), fileName);
}

