/* eslint-disable react-hooks/immutability -- the preview's expand/collapse timers and pending flags are
   refs written only from event handlers and their own timer callbacks, never during render */
import { sourceLangLabel } from '../shared/sourceLang';
import React, { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import { X, Download, Share2, Copy, Check, Sliders, Filter, ShieldAlert, TriangleAlert, ChevronDown, ChevronUp, Maximize2, Minimize2, Search } from 'lucide-react';
import { useDialog } from '../utils/editor/useDialog';
import { FilterStatus, SourceFilter, TranslationProject } from '../types';
import { copyTextToClipboard } from '../utils/storage/storage';
import { analyzeProjectQa } from '../utils/qa/placeholderCheck';
import {
  generateAndroidXml,
  isFallbackForcedByFilter,
  resolveEffectiveFallback,
  ExportOptions,
  defaultExportOptions,
  filterProjectItems,
} from '../utils/xml/xmlExporter';
import { translatableItems } from '../utils/items/translatable';
import { exportZipName, makeZipBlob } from '../utils/language/multiLang';
import { saveToDevice, shareFile } from '../utils/storage/saveFile';
import { useT, getActiveLanguage, isRtlLanguageCode } from '../i18n/i18n';
import { isolateRuns, tokenizeXmlLines, tokenClassName, type Token as XmlToken } from './HighlightedXml';
import { findSearchHits, indexNameLines, resolveIssueLine, stripSubKeyPrefix, type SearchHit } from '../utils/xml/previewLines';
import { PREVIEW_OVERSCAN, buildRowOffsets, enteringShift, rowTop, rowsInWindow } from '../utils/xml/previewWindow';

type OverlayRect = { top: number; left: number; width: number; height: number };

// One problem, resolved onto the line of the preview it belongs to. Display only.
type PreviewIssue = {
  id: string;
  line: number;
  tokens: string[];
  missing: boolean;
  message: string;
};

// Air between the row's three controls. At 14px the X, the expand and the copy button are far
// enough apart that a thumb aimed at one does not land on its neighbour.
const CONTROL_GAP = 14;
// The icons are 14px, well under a thumb. This stretches each button's tap area 6px past the icon
// on every side (26px, above the 24px WCAG 2.5.8 minimum) without moving anything: the stretch is an
// invisible pseudo-element, and the 14px gap leaves room for neighbours not to overlap.
const HIT_AREA = "relative after:absolute after:-inset-1.5 after:content-['']";

// One code line's height until the panel reports its own (11px text with leading-relaxed).
const FALLBACK_LINE_H = 18;
// The narrowest an explanation is allowed to get before it wraps into a column too thin to read.
const MIN_NOTE_WIDTH = 90;
// The preview's leading, which is the `leading-relaxed` class both panels carry (Tailwind: 1.625).
// Only used when a browser reports `line-height: normal`, but it has to move with that class: a
// different leading there would make this fallback quietly wrong.
const LEADING = 1.625;
// The panels' own padding (`p-4`, and `pb-2` on the expanded one) scrolls with the rows, so the row
// table starts this far into the scroll range and ends this far before its end.
const COLLAPSED_PAD = { top: 16, bottom: 16 };
const EXPANDED_PAD = { top: 16, bottom: 8 };

// The expanded preview travels between two boxes at the same speed, so the row above it and the
// panel inside it stay in step while the layer grows over the dialog body.
// The preview travels a long way, so the motion is short and front-loaded: most of the distance is
// covered in the first third and the rest eases out, which reads as quick rather than abrupt.
const OVERLAY_MS = 240;
const OVERLAY_EASE = 'cubic-bezier(0.05, 0.7, 0.1, 1)';
const OVERLAY_MIN_HEIGHT = 150;
// The line numbers keep the panel's own left margin, and the code follows the digits straight after
// them: the cell is exactly as wide as the widest number plus the 4px the bar needs.
const GUTTER_INSET = 16;
// Right padding of a gutter cell (pe-1): the gap between the number and the code.
const GUTTER_GAP = 4;
// Width of the bar an error line wears between its number and its code.
const BAR_W = 3;
// The gutter and the bottom controls move as part of the same motion. The gutter keeps the panel's
// full timing so the code slides back in step with the shrinking panel; the controls leave faster
// than the panel, so they are gone before the code reaches them.
const STRIP_MS = 150;
const STRIP_IN_DELAY = 60;
// The strip's own box travels with the panel: it gives its height back to the code as the panel
// collapses and takes it again as the panel opens. Without that the code keeps a strip-sized gap
// above the bottom edge for the whole collapse, so the last stretch is a bare clipped line and the
// code jumps by that gap the moment the squeezed panel takes over.
const STRIP_H = 32;
// Collapsing by drag: a short deliberate pull or a quick flick lets go, anything smaller springs
// back. The dead zone is what still counts as a plain press on the handle.
const DRAG_DEAD_ZONE = 6;      // px of movement that still counts as a press
const COLLAPSE_DISTANCE = 0.2; // share of the panel's height that collapses on release
const COLLAPSE_FLICK = 0.5;    // px per ms upward that collapses on release

// One line of the preview, as the row components below receive it.
type PreviewRowData = {
  index: number;
  tokens: XmlToken[];
  issues: PreviewIssue[];
  marks: string[];
  note: string;
  missing: boolean;
  chars: number;
  indent: number;
};

type TokenPart = { text: string; bad: boolean; hit: number | null };

// One pass over a token's own characters. A QA mark and a search hit both cut the token into
// pieces, and each piece carries whichever of the two covers it; the characters themselves are
// never touched, so selection, copy and the exported file stay exactly as they were.
const splitToken = (value: string, start: number, marks: string[], hits?: SearchHit[]): TokenPart[] => {
  // Nothing to cut this token for: no warning mark and no search hit reaches it, which is most
  // tokens of most rows. Answer without walking the token or building a range list.
  if (marks.length === 0 && (hits === undefined || hits.length === 0)) {
    return [{ text: value, bad: false, hit: null }];
  }
  const ranges: { s: number; e: number; bad: boolean; hit: number | null }[] = [];
  for (const mark of marks) {
    if (!mark) continue;
    let at = value.indexOf(mark);
    while (at >= 0) {
      ranges.push({ s: at, e: at + mark.length, bad: true, hit: null });
      at = value.indexOf(mark, at + mark.length);
    }
  }
  for (const hit of hits ?? []) {
    const s = Math.max(hit.start - start, 0);
    const e = Math.min(hit.end - start, value.length);
    if (e > s) ranges.push({ s, e, bad: false, hit: hit.index });
  }
  if (ranges.length === 0) return [{ text: value, bad: false, hit: null }];
  ranges.sort((a, b) => a.s - b.s || b.e - a.e);
  const parts: TokenPart[] = [];
  let cur = 0;
  for (const r of ranges) {
    const from = Math.max(r.s, cur);
    if (from > cur) parts.push({ text: value.slice(cur, from), bad: false, hit: null });
    const to = Math.max(r.e, from);
    if (to > from) parts.push({ text: value.slice(from, to), bad: r.bad, hit: r.hit });
    cur = Math.max(cur, to);
  }
  if (cur < value.length) parts.push({ text: value.slice(cur), bad: false, hit: null });
  return parts;
};

const hitClass = (hit: number | null, activeHit?: number) =>
  hit === null ? '' : hit === activeHit ? ' preview-search-hit is-current' : ' preview-search-hit';
const hitAttr = (hit: number | null) => (hit === null ? undefined : { 'data-search-hit': hit });

// Colour a line's tokens, wrapping only the offending token so the underline lands on it and
// nowhere else. A value (a text token) is laid out as one paragraph of its own direction, so an
// Arabic value reads as one sentence and the technical runs inside it keep their logical places;
// the tags and attributes around it stay isolated LTR. Every branch returns the characters the
// tokenizer produced, in the order it produced them.
const renderTokens = (
  tokens: XmlToken[],
  marks: string[],
  hits?: SearchHit[],
  activeHit?: number,
) => {
  const out: React.ReactNode[] = [];
  let offset = 0;
  tokens.forEach((token, ti) => {
    const parts = splitToken(token.value, offset, marks, hits);
    offset += token.value.length;
    if (token.type === 'text') {
      // One wrapper for the whole value: it is what keeps the sentence in one piece.
      out.push(
        <span key={ti} className="bidi-value">
          {parts.map((part, pi) =>
            part.bad || part.hit !== null ? (
              <span
                key={`b${pi}`}
                className={`${part.bad ? 'preview-bad-token' : ''}${hitClass(part.hit, activeHit)}`.trim()}
                {...hitAttr(part.hit)}
              >
                {isolateRuns(part.text, `${ti}-${pi}`)}
              </span>
            ) : (
              <React.Fragment key={`p${pi}`}>{isolateRuns(part.text, `${ti}-${pi}`)}</React.Fragment>
            )
          )}
        </span>
      );
      return;
    }
    const cls = tokenClassName(token.type);
    const base = `${cls ?? ''} bidi-iso`.trim();
    parts.forEach((part, pi) => {
      if (!part.text) return;
      const extra = `${part.bad ? ' preview-bad-token' : ''}${hitClass(part.hit, activeHit)}`;
      out.push(
        <span key={`${ti}-${pi}`} className={`${base}${extra}`} {...hitAttr(part.hit)}>
          {part.text}
        </span>
      );
    });
  });
  return out;
};

// The explanation under a marked line: its warning mark and its text, started on the first
// character of the code and wrapped to the panel's visible width.
const PreviewNote = ({ text, indent, noteWidth }: { text: string; indent: number; noteWidth: number }) => {
  // The mark sits in the room the explanation leaves before its text, and never to the left of the
  // note's own start: a line with no indentation leaves no room there, and the number column is
  // painted over it. At zero indent the mark takes the first 12px of the code column and the text
  // starts right after it.
  const markLeft = Math.max(0, indent - 12);
  return (
    <div className="preview-note relative" style={{ paddingLeft: markLeft + 12, maxWidth: noteWidth }}>
      <TriangleAlert
        aria-hidden="true"
        className="pointer-events-none absolute h-2.5 w-2.5 text-amber-500"
        style={{ left: markLeft, top: 1.75 }}
      />
      <span className="bidi-value">{isolateRuns(text, 'note')}</span>
    </div>
  );
};

// One code line of the expanded preview: its number, the bar an error line wears, its text and the
// explanation under it. Memoised, so a window shift or a state change elsewhere in the dialog
// re-renders the rows that changed and leaves the rest of the visible slice alone.
const PreviewCodeRow = React.memo(function PreviewCodeRow({
  row,
  gutterW,
  gutterShown,
  animating,
  hits,
  activeHit,
  current,
  lineH,
  indent,
  noteWidth,
}: {
  row: PreviewRowData;
  gutterW: number;
  gutterShown: boolean;
  animating: boolean;
  hits: SearchHit[] | undefined;
  activeHit: number;
  current: boolean;
  lineH: number;
  indent: number;
  noteWidth: number;
}) {
  // The number cell and the bar share the column: together they are gutterW wide, so the code starts
  // on the same x whether the bar is drawn or not. Both widths animate on the column's curve, so the
  // code keeps its x while the numbers come and go; the bar takes its width out of the cell's own
  // padding.
  const gutterStyle = {
    width: gutterShown ? gutterW - BAR_W : 0,
    paddingInlineEnd: gutterShown ? GUTTER_GAP - BAR_W : 0,
    opacity: gutterShown ? 1 : 0,
    transition: animating
      ? `width ${OVERLAY_MS}ms ${OVERLAY_EASE}, padding-inline-end ${OVERLAY_MS}ms ${OVERLAY_EASE}, opacity ${OVERLAY_MS}ms ${OVERLAY_EASE}`
      : 'none',
  };
  const barStyle = {
    width: gutterShown ? BAR_W : 0,
    transition: animating ? `width ${OVERLAY_MS}ms ${OVERLAY_EASE}` : 'none',
  };
  // An explanation row has no bar, so its number cell keeps the whole column.
  const noteGutterStyle = {
    width: gutterShown ? gutterW : 0,
    paddingInlineEnd: gutterShown ? GUTTER_GAP : 0,
    opacity: gutterShown ? 1 : 0,
    transition: gutterStyle.transition,
  };
  return (
    <>
      {/* A row is exactly one line tall whatever its text is made of: the window is cut from a table
          that assumes it, and a line mixing Arabic and Latin runs can otherwise grow by a fraction
          of a pixel from its fallback font, which over a thousand rows is a screenful. Overflow is
          left visible (not hidden) so the number column can stay sticky. */}
      <div
        data-preview-line={row.index}
        style={{ height: lineH }}
        className={`flex items-start${row.issues.length ? ' preview-row-error' : ''}${current ? ' preview-row-current' : ''}${row.missing ? ' preview-row-missing' : ''}`}
      >
        <span
          aria-hidden="true"
          className="preview-gutter-cell preview-gutter sticky left-0 shrink-0 select-none whitespace-pre text-left"
          style={gutterStyle}
        >
          {row.index + 1}
        </span>
        {/* The bar belongs to the line, not to the number column: it stands in the gap between the
            number and the code and travels with the code, so scrolling sideways takes it under the
            sticky column instead of leaving it parked over the numbers. */}
        <span
          aria-hidden="true"
          className={`preview-row-bar${row.issues.length || current ? ' is-issue' : ''}${current ? ' is-current' : ''}`}
          style={barStyle}
        />
        <div className="whitespace-pre">{renderTokens(row.tokens, row.marks, hits, activeHit)}</div>
      </div>
      {row.note && (
        <div data-preview-note="1" className="flex items-start">
          <span
            aria-hidden="true"
            className="preview-gutter-cell preview-gutter sticky left-0 shrink-0 select-none self-stretch"
            style={noteGutterStyle}
          />
          <PreviewNote text={row.note} indent={indent} noteWidth={noteWidth} />
        </div>
      )}
    </>
  );
});

// One line of the squeezed panel: no numbers and no explanation rows of its own, so the panel keeps
// its height and the code keeps its place.
const CollapsedPreviewRow = React.memo(function CollapsedPreviewRow({
  row,
  lineH,
  indent,
  noteWidth,
}: {
  row: PreviewRowData;
  lineH: number;
  indent: number;
  noteWidth: number;
}) {
  return (
    <>
      <div
        data-collapsed-line={row.index}
        style={{ height: lineH }}
        className={`flex items-start${row.issues.length ? ' preview-row-error' : ''}${row.missing ? ' preview-row-missing' : ''}`}
      >
        <div className="whitespace-pre">{renderTokens(row.tokens, row.marks)}</div>
      </div>
      {row.note && (
        <div data-collapsed-note="1" className="flex items-start">
          <PreviewNote text={row.note} indent={indent} noteWidth={noteWidth} />
        </div>
      )}
    </>
  );
});

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: TranslationProject;
  filterStatus?: FilterStatus;
  onFilterChange?: (status: FilterStatus) => void;
  sourceFilter?: SourceFilter;
  onSourceFilterChange?: (source: SourceFilter) => void;
  searchQuery?: string;
  appLang?: 'ar' | 'en';
}

// Width of one character of the code font. The preview is monospace, so a line's indentation and a
// search hit's x position are a multiplication rather than a measurement of the document: this is
// the only number either of them needs.
const charWidthCache = new Map<string, number>();
const measureCharWidth = (font: string): number => {
  if (!font) return 0;
  const cached = charWidthCache.get(font);
  if (cached !== undefined) return cached;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 0;
  ctx.font = font;
  const ten = ctx.measureText('0000000000').width;
  const width = ten > 0 ? ten / 10 : 0;
  // A zero is a failed measurement (no canvas, font not ready), not an answer worth keeping.
  if (width > 0) charWidthCache.set(font, width);
  return width;
};

// The first or last piece of text a row draws. A selection that does not reach these has not
// selected the row, whatever the rest of the page looks like.
const edgeText = (el: Element | null, which: 'first' | 'last'): Text | null => {
  if (!el) return null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let found: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node as Text).data.trim()) continue;
    if (which === 'first') return node as Text;
    found = node as Text;
  }
  return which === 'last' ? found : null;
};

// The computed `font` shorthand is an empty string in some engines, so it is rebuilt from its parts.
const fontOf = (style: CSSStyleDeclaration) =>
  style.font || `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`.trim();

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  project,
  filterStatus: externalFilterStatus = 'all',
  onFilterChange,
  sourceFilter: externalSourceFilter = 'all',
  onSourceFilterChange,
  searchQuery = '',
  appLang = 'ar',
}) => {
  const { t, tb } = useT();
  const isAr = appLang === 'ar';
  // Escape peels the preview's layers one at a time: the search bar, then the expanded panel, then the
  // dialog. useDialog listens on the document in the capture phase and stops the key there, so an
  // onKeyDown on the search input never sees Escape; this is the one place it can be handled.
  const dialogRef = useDialog(isOpen, () => handleDialogEscape());
  const [options, setOptions] = useState<ExportOptions>(defaultExportOptions);
  const [copied, setCopied] = useState(false);
  // The placeholder/tag warning starts expanded; its title toggles it open/closed.
  // It must start expanded: export is blocked until the user acknowledges the warning, so the
  // issues and the acknowledge checkbox must be visible as soon as the modal opens with blocking issues.
  const [warningExpanded, setWarningExpanded] = useState(true);
  const [localFilterStatus, setLocalFilterStatus] = useState<FilterStatus>('all');
  const [localSourceFilter, setLocalSourceFilter] = useState<SourceFilter>('all');

  const activeFilterStatus = onFilterChange ? externalFilterStatus : localFilterStatus;
  const activeSourceFilter = onSourceFilterChange ? externalSourceFilter : localSourceFilter;

  const setFilterStatus = (status: FilterStatus) => {
    if (onFilterChange) onFilterChange(status);
    else setLocalFilterStatus(status);
  };

  const setSourceFilter = (source: SourceFilter) => {
    if (onSourceFilterChange) onSourceFilterChange(source);
    else setLocalSourceFilter(source);
  };

  // Compute strings matching the current active filter
  const filteredItems = useMemo(() => {
    return filterProjectItems(
      project.items,
      activeFilterStatus,
      searchQuery,
      activeSourceFilter
    );
  }, [project.items, activeFilterStatus, searchQuery, activeSourceFilter]);

  const itemsToExport = options.onlyMatchingFilter ? filteredItems : project.items;

  // The filter can force the fallback on: exporting nothing but untranslated strings with it off would
  // write an empty file, so the export carries the source text there whatever the stored flag says.
  // The checkbox and the lines under it follow what actually runs, not the flag.
  const fallbackForcedByFilter = useMemo(
    () => isFallbackForcedByFilter(itemsToExport, options),
    [itemsToExport, options]
  );
  const effectiveFallbackToSource = useMemo(
    () => resolveEffectiveFallback(itemsToExport, options),
    [itemsToExport, options]
  );

  // The line under the fallback option explains what happens to a string-array's untranslated items, so
  // it is only worth showing when the project actually has an array. Worked out once per project, not
  // once per render.
  const hasStringArray = useMemo(() => project.items.some((item) => item.type === 'array'), [project.items]);

  // Wrong or missing placeholders (%s, %1$d, tags) crash or garble the app at runtime, so exporting them needs a deliberate OK
  // 'documents' = in the device Documents folder, 'download' = a browser download; the share sheet is its own feedback
  const [saveState, setSaveState] = useState<'idle' | 'working' | 'documents' | 'download' | 'error' | 'share-error'>('idle');
  const [allowBroken, setAllowBroken] = useState(false);
  // Expanded preview: error navigation. Off, the two arrows jump to the start and the end of the
  // preview. On, they step through the file's errors in document order and the counter shows where
  // the preview is standing.
  const [errorNav, setErrorNav] = useState(false);
  const [errorPos, setErrorPos] = useState(0);
  // Search inside the preview. The bar lives with the expanded panel: opening it expands the panel,
  // and collapsing the panel closes it. The text is read from the input when the search runs, so
  // typing never re-renders a thousand rows.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchPos, setSearchPos] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Whether the bar is what opened the panel, so closing the bar can put the panel back.
  const searchOpenedPreview = useRef(false);
  // One QA pass feeds both the export guard and the marks in the preview.
  const qaIssues = useMemo(
    () => analyzeProjectQa(itemsToExport, project.targetLang).allIssues,
    [itemsToExport, project.targetLang]
  );
  const blockingIssues = useMemo(
    () => qaIssues.filter((iss) => iss.severity === 'error' && (iss.category === 'placeholder' || iss.category === 'html')),
    [qaIssues]
  );
  const exportBlocked = blockingIssues.length > 0 && !allowBroken;

  // Generate XML dynamically based on options and active filter
  const generatedXml = useMemo(() => {
    return generateAndroidXml(itemsToExport, options, project);
  }, [itemsToExport, options, project]);

  // Every problem the QA pass reports for the strings this preview shows, resolved to the line of
  // the generated XML that declares it, in document order. Display only: nothing here touches the
  // XML that gets copied or saved.
  // The generated XML split once: the QA marks and the search both read it.
  const xmlLines = useMemo(() => generatedXml.split('\n'), [generatedXml]);
  // Read on every render, so switching the app's language while the dialog is open refreshes the notes.
  const arabicNotes = isRtlLanguageCode(getActiveLanguage());

  const previewIssues = useMemo(() => {
    if (qaIssues.length === 0) return [] as PreviewIssue[];
    const lines = xmlLines;
    const nameIndex = indexNameLines(lines);
    const itemsById = new Map(itemsToExport.map((item) => [item.id, item]));
    const out: PreviewIssue[] = [];
    for (const iss of qaIssues) {
      const line = resolveIssueLine(lines, nameIndex, iss, itemsById.get(iss.itemId));
      if (line < 0) continue;
      const text = lines[line] ?? '';
      // A token the QA pass names but the line does not contain is the missing half of the pair:
      // there is nothing to underline, so the row gets a tint and a flag instead.
      const present = iss.tokens.filter((tok) => tok && text.includes(tok));
      out.push({
        id: iss.id,
        line,
        tokens: present,
        missing: iss.tokens.length > 0 && present.length === 0,
        message: stripSubKeyPrefix(arabicNotes ? iss.messageAr : iss.messageEn, iss.subKey),
      });
    }
    return out.sort((a, b) => a.line - b.line);
  }, [itemsToExport, qaIssues, xmlLines, arabicNotes]);

  // The preview is a grid of rows: one row per line of XML, plus a row of its own under any line
  // that has a problem. Splitting the text into rows is what makes a line number correct by
  // construction and lets an explanation sit under its line without a single character of the
  // XML moving.
  const previewLines = useMemo(() => tokenizeXmlLines(generatedXml), [generatedXml]);

  const previewRows = useMemo(() => {
    const byLine = new Map<number, PreviewIssue[]>();
    for (const iss of previewIssues) {
      const list = byLine.get(iss.line);
      if (list) list.push(iss);
      else byLine.set(iss.line, [iss]);
    }
    return previewLines.map((tokens, index) => {
      const issues = byLine.get(index) ?? [];
      const marks: string[] = [];
      const messages: string[] = [];
      let missing = false;
      for (const iss of issues) {
        for (const tok of iss.tokens) if (!marks.includes(tok)) marks.push(tok);
        if (!messages.includes(iss.message)) messages.push(iss.message);
        if (iss.missing) missing = true;
      }
      // Several problems on one line get one explanation line, with the rest counted.
      const note =
        messages.length === 0
          ? ''
          : messages.length === 1
            ? messages[0]
            : `${messages[0]} (+${messages.length - 1})`;
      // The line's own text and how many spaces it starts with: the explanation under it begins on
      // the first character of the code, and the widest line sets the content width, so both are
      // read off the tokens once instead of being measured from the document later.
      let text = '';
      for (const token of tokens) text += token.value;
      const indent = text.length - text.trimStart().length;
      return { index, tokens, issues, marks, note, missing, chars: text.length, indent };
    });
  }, [previewLines, previewIssues]);

  // The collapsed panel shows the same rows without a trailing empty one: a file that ends with a
  // newline would otherwise grow a blank line the panel never had before.
  const collapsedRows = useMemo(
    () => (previewRows.length > 1 && previewRows[previewRows.length - 1].tokens.length === 0
      ? previewRows.slice(0, -1)
      : previewRows),
    [previewRows],
  );

  // Every occurrence of the search text in reading order: line by line, and left to right inside a
  // line, so two hits on the same line are two separate stops. Case-insensitive, because a search
  // for a key name should find it whatever the tag around it looks like.
  const searchHits = useMemo<SearchHit[]>(() => findSearchHits(xmlLines, searchTerm), [xmlLines, searchTerm]);

  const hitsByLine = useMemo(() => {
    const map = new Map<number, SearchHit[]>();
    for (const hit of searchHits) {
      const list = map.get(hit.line);
      if (list) list.push(hit);
      else map.set(hit.line, [hit]);
    }
    return map;
  }, [searchHits]);

  const searchActive = searchTerm.trim().length > 0;
  // While a search has results the arrows belong to it: one pair of arrows, one counter, one thing
  // they can be stepping through at a time.
  const searchNav = searchActive && searchHits.length > 0;
  const activeHit = searchNav ? searchHits[Math.min(searchPos, searchHits.length - 1)].index : -1;

  // The listener is on the document, not on the panels: a copy event is delivered to the node the
  // selection starts in, and a panel that selects itself on a tap still has the page around it. Only
  // a selection that is the preview's own content is replaced; a wider selection is left alone.
  useEffect(() => {
    if (!isOpen) return;
    const onCopy = (event: ClipboardEvent) => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
      const anchor = selection.anchorNode;
      const content = Array.from(document.querySelectorAll<HTMLElement>('[data-preview-content]')).find(
        (el) => selection.containsNode(el, false) || (anchor !== null && el.contains(anchor))
      );
      if (!content) return;
      const drawn = content.querySelectorAll<HTMLElement>('[data-preview-line], [data-collapsed-line]');
      if (drawn.length === 0) return;
      const first = edgeText(drawn[0].lastElementChild, 'first');
      const last = edgeText(drawn[drawn.length - 1].lastElementChild, 'last');
      if (!first || !last) return;
      // The selection has to reach the first character of the first row drawn and the last character
      // of the last one. Counting characters instead is what the ratio did, and it was fooled in both
      // directions: the number column is drawn but not always selected, and selecting most of the
      // rows still adds up to most of the characters.
      const range = selection.getRangeAt(0);
      if (range.comparePoint(first, 0) !== 0) return;
      if (range.comparePoint(last, last.length) !== 0) return;
      event.clipboardData?.setData('text/plain', generatedXml);
      event.preventDefault();
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, [isOpen, generatedXml]);

  const previewRef = useRef<HTMLDivElement>(null);
  const [previewAtEnd, setPreviewAtEnd] = useState(false);
  // The scrollbar corner marker only belongs on screen when the reader has reached the last
  // line of the preview, whatever the horizontal position.
  const syncPreviewEnd = () => {
    const el = previewRef.current;
    if (!el) return;
    setPreviewAtEnd(el.scrollTop + el.clientHeight >= el.scrollHeight - 1);
  };
  // The scrollbar thumb is hidden at rest and only shows while the block is being scrolled.
  const [previewScrolling, setPreviewScrolling] = useState(false);
  const scrollTimer = useRef<number | null>(null);
  // The expanded panel's indicator has its own timer: sharing one made each panel cancel the other's.
  const expandedScrollTimer = useRef<number | null>(null);
  // A panel's scroll position, read on the next frame instead of on every scroll event: the window
  // is rebuilt from it, and one rebuild per frame is all a flick can use.
  const scrollFrame = useRef<{ c: number | null; e: number | null }>({ c: null, e: null });
  const trackScroll = (panel: 'c' | 'e', el: HTMLElement | null, set: (top: number) => void) => {
    if (scrollFrame.current[panel] !== null) return;
    scrollFrame.current[panel] = window.requestAnimationFrame(() => {
      scrollFrame.current[panel] = null;
      if (el) set(el.scrollTop);
    });
  };
  const handlePreviewScroll = () => {
    syncPreviewEnd();
    trackScroll('c', previewRef.current, setCollapsedTop);
    // While the layer is coming down nobody is scrolling the panel: an event here is the layout
    // settling, and it must not flash the indicator at the end of the collapse.
    if (collapsePending.current || expandPending.current) {
      setPreviewScrolling(false);
      return;
    }
    setPreviewScrolling(true);
    if (scrollTimer.current) window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => setPreviewScrolling(false), 700);
  };
  useEffect(() => {
    syncPreviewEnd();
  }, [generatedXml]);
  useEffect(() => () => {
    if (scrollTimer.current) window.clearTimeout(scrollTimer.current);
    if (expandedScrollTimer.current) window.clearTimeout(expandedScrollTimer.current);
    if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
    if (expandTimer.current) window.clearTimeout(expandTimer.current);
  }, []);

  // ---- Expanded preview ---------------------------------------------------
  // The panel lifts out of the dialog's scrolling list and fills the body between the dialog's
  // header and its footer, over the options card and the warning. It is its own layer over the same
  // body, so the list underneath never moves, keeps its scroll position and keeps its corner masks
  // and gutters exactly as they are.
  const bodyRef = useRef<HTMLDivElement>(null);
  const flowRowRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const overlayPanelRef = useRef<HTMLDivElement>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [overlayRect, setOverlayRect] = useState<OverlayRect | null>(null);
  const [overlayAnimating, setOverlayAnimating] = useState(false);
  const [overlayRowInset, setOverlayRowInset] = useState(0);
  const [iconExpanded, setIconExpanded] = useState(false);
  const [backdropShown, setBackdropShown] = useState(false);
  const [expandedScrolling, setExpandedScrolling] = useState(false);
  const gutterRef = useRef<HTMLPreElement>(null);
  const [gutterW, setGutterW] = useState(0);
  // What each panel is: the box its window is cut from, one code line's height and one character's
  // width. Every position in the preview is built from these three, so a thousand lines and ten
  // lines cost the same to lay out.
  const [collapsedBox, setCollapsedBox] = useState({ width: 0, height: 0 });
  const [expandedBox, setExpandedBox] = useState({ width: 0, height: 0 });
  const [lineH, setLineH] = useState(FALLBACK_LINE_H);
  const [charW, setCharW] = useState(0);
  // Where each panel is scrolled to.
  const [collapsedTop, setCollapsedTop] = useState(0);
  const [expandedTop, setExpandedTop] = useState(0);
  // Height of each explanation row, keyed "<panel>:<row>". Only rows in the window are in the
  // document, so only those are measured, and the height is kept for the next time the row appears.
  const [noteHeights, setNoteHeights] = useState<Record<string, number>>({});

  // The row table each panel scrolls: one entry per row, tall enough for the code line and for the
  // explanation under it once that has been measured.
  const collapsedOffsets = useMemo(
    () => buildRowOffsets(collapsedRows.length, (index) => lineH + (noteHeights[`c:${index}`] ?? 0)),
    [collapsedRows.length, lineH, noteHeights]
  );
  const expandedOffsets = useMemo(
    () => buildRowOffsets(previewRows.length, (index) => lineH + (noteHeights[`e:${index}`] ?? 0)),
    [previewRows.length, lineH, noteHeights]
  );
  // Where the expanded panel has to be scrolled to put a row in view: the row is centred, and comes
  // down just far enough to keep its explanation with it. It is pure, worked out from the row table,
  // so a jump can be decided while rendering instead of after a render has drawn the window it is
  // about to leave.
  const topForRow = (line: number) => {
    const index = Math.max(0, Math.min(previewRows.length - 1, line));
    const top = rowTop(expandedOffsets, index) + EXPANDED_PAD.top;
    // The panel's own box, not the scroller's: this is worked out while rendering, and reading a ref
    // there is exactly what React forbids. The scroll that lands the jump corrects any difference.
    const height = expandedBox.height;
    const noteH = noteHeights[`e:${index}`] ?? 0;
    let target = top - Math.max(0, (height - lineH) / 2);
    const keepNote = top + lineH + noteH + 6 - height;
    if (keepNote > target) target = keepNote;
    const max = Math.max(
      0,
      rowTop(expandedOffsets, previewRows.length) + EXPANDED_PAD.top + EXPANDED_PAD.bottom - height
    );
    return Math.max(0, Math.min(max, target));
  };

  // The slice of each panel that is in the document: the visible rows and a few either side.
  const collapsedWindow = useMemo(
    () => rowsInWindow(collapsedOffsets, collapsedTop - COLLAPSED_PAD.top, collapsedBox.height, PREVIEW_OVERSCAN),
    [collapsedOffsets, collapsedTop, collapsedBox.height]
  );
  // A search jump is decided here, while rendering: the row table already knows where the first hit
  // is, so the window is cut at the hit in the same render that draws its marks. Before, the term
  // and the window were set in two steps, so the panel drew the old window with the new marks and
  // then jumped away from it, which on his file cost a whole extra render of 87 rows.
  const [searchJumpSeq, setSearchJumpSeq] = useState<number | null>(null);
  // The jump stays the window's position until the panel scrolls: the scroll that lands it, or the
  // reader's own, is what hands the position back to the scroll handler.
  const [landedJumpSeq, setLandedJumpSeq] = useState<number | null>(null);
  const jumpPending = searchJumpSeq !== null && searchJumpSeq !== landedJumpSeq;
  const jumpLine = jumpPending ? (searchHits[0]?.line ?? null) : null;
  const jumpTop = jumpLine === null ? null : topForRow(jumpLine);
  const expandedWindowTop = jumpTop ?? expandedTop;
  const expandedWindow = useMemo(
    () => rowsInWindow(expandedOffsets, expandedWindowTop - EXPANDED_PAD.top, expandedBox.height, PREVIEW_OVERSCAN),
    [expandedOffsets, expandedWindowTop, expandedBox.height]
  );
  // The longest line decides how wide the code is, so the horizontal scroll range stays put while
  // rows come and go instead of jumping to whatever happens to be on screen.
  const widestChars = useMemo(() => previewRows.reduce((max, row) => Math.max(max, row.chars), 0), [previewRows]);
  const codeWidth = charW > 0 && widestChars > 0 ? Math.ceil(widestChars * charW) + 2 : 0;
  // Keep the heights of the explanation rows that are on screen. Only the rows in the window are in
  // the document, so this reads a handful of boxes however long the file is, and it hands back the
  // same object when nothing moved so the next render is not forced.
  const noteMeasured = (prev: Record<string, number>, next: Record<string, number>) => {
    const keys = Object.keys(next);
    if (keys.length === 0) return prev;
    if (keys.every((key) => prev[key] === next[key])) return prev;
    return { ...prev, ...next };
  };
  const [gutterShown, setGutterShown] = useState(false);
  const [controlsShown, setControlsShown] = useState(false);
  const [stripOpen, setStripOpen] = useState(false);
  const collapsePending = useRef(false);
  const expandPending = useRef(false);
  const expandTimer = useRef<number | null>(null);
  // The frame a re-fit is measured on: the box a resize leaves behind is only there one frame later.
  const refitFrame = useRef<number | null>(null);
  // The list's own scroll position, held while the expanded layer is up and put back when it goes,
  // so collapsing can never leave the list parked somewhere else.
  const listScrollRef = useRef(0);
  const collapseTimer = useRef<number | null>(null);
  const dragRef = useRef<{
    startY: number;
    startHeight: number;
    height: number;
    moved: boolean;
    samples: { t: number; y: number }[];
  } | null>(null);
  // The user's motion preference, kept live so switching it takes effect without a reload.
  const [reduceMotion, setReduceMotion] = useState(
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduceMotion(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // The dialog stays mounted while it is closed (App keeps it in the tree), so without this a dialog
  // closed with the preview expanded, or with a search open, would come back that way. State is put
  // away during the render that sees `isOpen` turn false (React's pattern for state that follows a
  // prop); the refs are cleared in the effect below.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (!isOpen) {
      setOverlayOpen(false);
      setOverlayRect(null);
      setOverlayAnimating(false);
      setIconExpanded(false);
      setBackdropShown(false);
      setGutterShown(false);
      setControlsShown(false);
      setStripOpen(false);
      setErrorNav(false);
      setErrorPos(0);
      setSearchOpen(false);
      setSearchTerm('');
      setSearchPos(0);
    }
  }
  useEffect(() => {
    if (isOpen) return;
    collapsePending.current = false;
    expandPending.current = false;
    searchOpenedPreview.current = false;
  }, [isOpen]);

  // Where the preview block sits right now (its header row and its panel), and where the expanded
  // layer starts and ends inside the same body.
  const measurePreview = () => {
    const body = bodyRef.current;
    const row = flowRowRef.current;
    const panel = previewRef.current;
    if (!body || !row || !panel) return null;
    const b = body.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    // The list can be scrolled so the panel runs past the body's bottom edge; the layer starts
    // inside the body whatever the scroll position.
    const top = Math.max(0, r.top - b.top);
    return {
      collapsed: {
        top,
        left: p.left - b.left,
        width: p.width,
        height: Math.min(p.top + p.height - r.top, b.height - top),
      },
      expanded: { top: 0, left: 0, width: b.width, height: b.height },
      rowInset: p.left - b.left,
    };
  };

  // One read of both panels: the box each window is cut from, the line height the rows are built
  // from and the character width the indentation and the explanations are built from.
  const measurePanels = () => {
    const collapsed = previewRef.current;
    if (collapsed) {
      const style = getComputedStyle(collapsed);
      // `line-height: normal` parses to NaN. The rows are then built from the font size and the
      // panel's own leading rather than from a silent fallback that is not the real height.
      const lh = parseFloat(style.lineHeight);
      const fontSize = parseFloat(style.fontSize);
      setLineH(lh > 0 ? lh : (fontSize > 0 ? fontSize : 11) * LEADING);
      const w = measureCharWidth(fontOf(style));
      if (w > 0) setCharW(w);
      const width = collapsed.clientWidth;
      const height = collapsed.clientHeight;
      setCollapsedBox((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    }
    const expanded = overlayPanelRef.current;
    if (expanded) {
      const width = expanded.clientWidth;
      const height = expanded.clientHeight;
      setExpandedBox((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    }
  };

  const openOverlay = () => {
    if (overlayOpen) return;
    const m = measurePreview();
    if (!m) return;
    const list = listRef.current;
    if (list) listScrollRef.current = list.scrollTop;
    setOverlayRowInset(m.rowInset);
    setOverlayRect(m.collapsed);
    setOverlayAnimating(false);
    setIconExpanded(false);
    setBackdropShown(false);
    setGutterShown(false);
    setControlsShown(false);
    setOverlayOpen(true);
    // Growing from the strip to the full body fires scroll events of its own (the panel takes the
    // strip's scroll position). Nobody is scrolling yet, so the indicators stay off until the
    // animation lands.
    if (!reduceMotion) {
      expandPending.current = true;
      if (expandTimer.current) window.clearTimeout(expandTimer.current);
      expandTimer.current = window.setTimeout(() => {
        expandTimer.current = null;
        expandPending.current = false;
      }, OVERLAY_MS + 140);
    }
  };

  // The one way a collapse ends, whether the height transition reports back or the fallback timer
  // has to do it, so the layer can never be left standing open.
  const finishCollapse = () => {
    if (!collapsePending.current) return;
    collapsePending.current = false;
    setOverlayAnimating(false);
    setOverlayOpen(false);
    setOverlayRect(null);
  };

  const armCollapseFallback = (ms: number) => {
    if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
    collapseTimer.current = window.setTimeout(() => {
      collapseTimer.current = null;
      finishCollapse();
    }, ms);
  };

  const closeOverlay = () => {
    if (!overlayOpen || collapsePending.current) return;
    const m = measurePreview();
    if (!m) return;
    // Error navigation belongs to the expanded panel only, and so does the search bar: collapsing
    // the panel takes the bar and its marks down with it.
    setErrorNav(false);
    setErrorPos(0);
    searchOpenedPreview.current = false;
    setSearchOpen(false);
    setSearchTerm('');
    setSearchPos(0);
    if (searchInputRef.current) searchInputRef.current.value = '';
    // The list stays exactly where it was; the preview card keeps the code position it had before
    // the layer opened, so the hand-off shows the same lines at the same size.
    setIconExpanded(false);
    setBackdropShown(false);
    setGutterShown(false);
    setControlsShown(false);
    setStripOpen(false);
    // The squeezed panel takes over the same window the layer was left at, so the code does not
    // move when the layer goes. It is behind the opaque layer here, so the change is not seen.
    if (overlayPanelRef.current && previewRef.current) {
      previewRef.current.scrollTop = overlayPanelRef.current.scrollTop;
      setCollapsedTop(previewRef.current.scrollTop);
    }
    // The layer comes down with no scrollbar showing anywhere: the strip's indicator and the panel's
    // are both switched off for the length of the collapse.
    if (scrollTimer.current) {
      window.clearTimeout(scrollTimer.current);
      scrollTimer.current = null;
    }
    setPreviewScrolling(false);
    if (expandedScrollTimer.current) {
      window.clearTimeout(expandedScrollTimer.current);
      expandedScrollTimer.current = null;
    }
    setExpandedScrolling(false);
    expandPending.current = false;
    if (expandTimer.current) {
      window.clearTimeout(expandTimer.current);
      expandTimer.current = null;
    }
    if (reduceMotion) {
      setOverlayOpen(false);
      setOverlayRect(null);
      return;
    }
    collapsePending.current = true;
    setOverlayAnimating(true);
    setOverlayRect(m.collapsed);
    // If the height transition never reports back (an interrupted animation, a frame the browser
    // drops), the layer still has to come down rather than sit there as a strip.
    armCollapseFallback(OVERLAY_MS + 140);
  };

  // The motion setting is read through a ref rather than a dependency: the open sequence copies the preview's
  // scroll position and moves the focus, so re-running it because the setting changed mid-open would undo both.
  // This layout effect is declared first, so the ref is fresh before the one below runs.
  const reduceMotionRef = useRef(reduceMotion);
  useLayoutEffect(() => {
    reduceMotionRef.current = reduceMotion;
  }, [reduceMotion]);

  // The layer mounts on the panel's own box, then grows into the body on the next frame; without
  // that frame the browser has no starting box to animate from.
  useLayoutEffect(() => {
    if (!overlayOpen) return;
    const m = measurePreview();
    if (!m) return;
    if (overlayPanelRef.current && previewRef.current) {
      overlayPanelRef.current.scrollTop = previewRef.current.scrollTop;
      setExpandedTop(overlayPanelRef.current.scrollTop);
    }
    // The button that opened the layer sits in the list that just became inert, so the focus would
    // fall to the page. Put it on the panel (the search field, when it is open, takes it next).
    overlayPanelRef.current?.focus({ preventScroll: true });
    // The gutter's own width, measured while it is still clipped to nothing, gives the animation
    // its end value whatever the line count.
    if (gutterRef.current) setGutterW(gutterRef.current.getBoundingClientRect().width);
    measurePanels();
    if (reduceMotionRef.current) {
      setOverlayRect(m.expanded);
      setIconExpanded(true);
      setBackdropShown(true);
      setGutterShown(true);
      setControlsShown(true);
      setStripOpen(true);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      setOverlayAnimating(true);
      setIconExpanded(true);
      setBackdropShown(true);
      setGutterShown(true);
      setControlsShown(true);
      setStripOpen(true);
      setOverlayRect(m.expanded);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [overlayOpen]);

  // Put the list back where it was when the layer closes, whatever moved it in between.
  const overlayWasOpen = useRef(false);
  const isOpenRef = useRef(isOpen);
  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);
  useEffect(() => {
    if (overlayOpen) {
      overlayWasOpen.current = true;
      return;
    }
    const list = listRef.current;
    if (list && list.scrollTop !== listScrollRef.current) list.scrollTop = listScrollRef.current;
    // The layer took the focus with it when it went: hand it back to the button that opened it.
    if (overlayWasOpen.current) {
      overlayWasOpen.current = false;
      if (isOpenRef.current && (!document.activeElement || document.activeElement === document.body)) {
        document.getElementById('export-preview-expand-btn')?.focus({ preventScroll: true });
      }
    }
  }, [overlayOpen]);

  // A rotation, a keyboard or anything else that moves the dialog re-fits the layer to the body.
  //
  // The box is observed rather than only the window. The dialog is capped by `100dvh`, and the
  // dynamic viewport units land after the resize event a phone's soft keyboard raises: read in the
  // event, the box is still the one being left, so the layer kept the previous height for good. That
  // was both halves of the report: too tall for the dialog while the keyboard was up (its bottom and
  // its arrows clipped), and a strip in a full-height dialog once the keyboard went. A
  // ResizeObserver reports after layout, so the box it reports is the one the panel actually has.
  useEffect(() => {
    if (!isOpen) return;
    const refit = () => {
      if (refitFrame.current) window.cancelAnimationFrame(refitFrame.current);
      refitFrame.current = window.requestAnimationFrame(() => {
        refitFrame.current = null;
        measurePanels();
        // Mid-flight the layer owns its own box: its transition reports back when it lands, and a
        // re-fit now would snap it to the end. A drag owns the height the same way.
        if (!overlayOpen || expandPending.current || dragRef.current) return;
        const m = measurePreview();
        if (!m) return;
        setOverlayRowInset(m.rowInset);
        // A resize in the middle of a collapse (a phone's keyboard or its browser chrome coming
        // back) moves the card, so the collapse has to be pointed at the card's new box.
        if (collapsePending.current) {
          setOverlayRect(m.collapsed);
          // The fallback moves out with it: a keyboard can take a few hundred milliseconds to
          // settle, and the height transition reports back once the target stops moving.
          armCollapseFallback(OVERLAY_MS + 400);
          return;
        }
        setOverlayAnimating(false);
        setOverlayRect(m.expanded);
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refit);
    for (const el of [previewRef.current, overlayPanelRef.current, bodyRef.current]) {
      if (el && observer) observer.observe(el);
    }
    window.addEventListener('resize', refit);
    window.visualViewport?.addEventListener('resize', refit);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', refit);
      window.visualViewport?.removeEventListener('resize', refit);
      if (refitFrame.current) window.cancelAnimationFrame(refitFrame.current);
      refitFrame.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, overlayOpen]);

  // The window each panel had when its explanations were last read, to tell a row that has just
  // come into the document from one that was already drawn.
  const lastWindow = useRef({ c: { start: 0, end: 0 }, e: { start: 0, end: 0 } });

  // How tall the explanation rows on screen are. Only the rows in the window are in the document, so
  // this reads a handful of boxes however long the file is, and it hands the same object back when
  // nothing moved so the next render is not forced. An explanation wraps to the panel's width, so a
  // new width re-reads the rows that are on screen; the other rows keep their last height until they
  // scroll in, where the difference is taken out of the scroll position below.
  //
  // A row that comes in above the viewport arrives with a height the table has not seen yet (or saw
  // at another width), and everything under it would slide by the difference. It is added to the
  // panel's scroll position here, in the same layout pass, so nothing moves on screen.
  const readNotes = (
    panel: HTMLElement | null,
    key: 'c' | 'e',
    noteAttr: string,
    lineAttr: string,
    win: { start: number; end: number },
    setTop: (top: number) => void
  ) => {
    if (!panel) {
      lastWindow.current[key] = { start: 0, end: 0 };
      return;
    }
    const heights: Record<string, number> = {};
    const notes: { index: number; height: number; top: number }[] = [];
    for (const note of panel.querySelectorAll<HTMLElement>(`[${noteAttr}]`)) {
      const line = (note.previousElementSibling as HTMLElement | null)?.getAttribute(lineAttr);
      if (line === null || line === undefined) continue;
      const height = note.offsetHeight;
      if (height <= 0) continue;
      heights[`${key}:${line}`] = height;
      notes.push({ index: Number(line), height, top: note.getBoundingClientRect().top });
    }
    const shift = enteringShift(
      notes,
      (index) => noteHeights[`${key}:${index}`] ?? 0,
      lastWindow.current[key],
      panel.getBoundingClientRect().top
    );
    lastWindow.current[key] = { start: win.start, end: win.end };
    if (shift !== 0) {
      panel.scrollTop += shift;
      setTop(panel.scrollTop);
    }
    setNoteHeights((prev) => noteMeasured(prev, heights));
  };

  // The jump's scroll position lands before the paint: the window was cut at the hit above, so this
  // commit has to be painted showing that part of the file, not the part it was scrolled to before.
  useLayoutEffect(() => {
    if (!jumpPending || jumpTop === null) return;
    const sc = overlayPanelRef.current;
    // The window was cut at the hit, so the panel has to be showing that part of the file when this
    // commit is painted. The scroll event that follows hands the position to the scroll handler,
    // which takes the jump down.
    if (sc && Math.abs(sc.scrollTop - jumpTop) > 0.5) sc.scrollTop = jumpTop;
  }, [jumpPending, jumpTop]);

  useLayoutEffect(() => {
    readNotes(previewRef.current, 'c', 'data-collapsed-note', 'data-collapsed-line', collapsedWindow, setCollapsedTop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsedWindow.start, collapsedWindow.end, collapsedBox.width]);

  useLayoutEffect(() => {
    readNotes(overlayPanelRef.current, 'e', 'data-preview-note', 'data-preview-line', expandedWindow, setExpandedTop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedWindow.start, expandedWindow.end, expandedBox.width, gutterShown]);

  const handleOverlayTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== overlayRef.current || e.propertyName !== 'height') return;
    setOverlayAnimating(false);
    // The layer has reached the body's box: that is the panel's real size, and the window is cut
    // from it.
    measurePanels();
    if (collapseTimer.current) {
      window.clearTimeout(collapseTimer.current);
      collapseTimer.current = null;
    }
    if (expandPending.current) {
      expandPending.current = false;
      if (expandTimer.current) {
        window.clearTimeout(expandTimer.current);
        expandTimer.current = null;
      }
    }
    finishCollapse();
  };

  // Pressing the handle collapses; dragging it upward shrinks the panel with the finger, then it
  // either finishes collapsing or springs back.
  const onHandleDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!overlayRect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startY: e.clientY,
      startHeight: overlayRect.height,
      height: overlayRect.height,
      moved: false,
      samples: [{ t: e.timeStamp, y: e.clientY }],
    };
    setOverlayAnimating(false);
  };

  const onHandleMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const raised = drag.startY - e.clientY;
    if (Math.abs(raised) > DRAG_DEAD_ZONE) drag.moved = true;
    // Only the last 120ms matter for the flick, so a slow start does not count against it.
    drag.samples.push({ t: e.timeStamp, y: e.clientY });
    const cutoff = e.timeStamp - 120;
    while (drag.samples.length > 2 && drag.samples[0].t < cutoff) drag.samples.shift();
    const height = Math.min(drag.startHeight, Math.max(OVERLAY_MIN_HEIGHT, drag.startHeight - raised));
    drag.height = height;
    setOverlayRect((r) => (r ? { ...r, height } : r));
  };

  const onHandleUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const first = drag.samples[0];
    const last = drag.samples[drag.samples.length - 1];
    const dt = last.t - first.t;
    const velocity = dt > 0 ? (first.y - last.y) / dt : 0; // px per ms upward
    const pulled = drag.height <= drag.startHeight * (1 - COLLAPSE_DISTANCE);
    const flicked = velocity >= COLLAPSE_FLICK;
    if (!drag.moved || pulled || flicked) {
      closeOverlay();
      return;
    }
    const m = measurePreview();
    if (!m) return;
    setOverlayAnimating(true);
    setOverlayRect(m.expanded);
  };

  // Line numbers are drawn per row, in their own gutter cell, so the code keeps its own line boxes and
  // bidi behaviour and the numbers are never part of the copied or exported text. The column is as wide
  // as the widest number, so measuring that one number is enough.
  const widestLineNumber = String(previewRows.length);

  // The number column's width and the panel's inset from the body are needed before the preview is
  // ever opened: the squeezed panel's left padding is built from them. Measured before paint, when
  // the dialog opens and whenever the line count changes the column's width.
  useLayoutEffect(() => {
    if (!isOpen) return;
    if (gutterRef.current) setGutterW(gutterRef.current.getBoundingClientRect().width);
    const m = measurePreview();
    if (m) setOverlayRowInset(m.rowInset);
    measurePanels();
  }, [isOpen, widestLineNumber]);

  const scrollExpandedTo = (where: 'start' | 'end') => {
    const el = overlayPanelRef.current;
    if (!el) return;
    el.scrollTo({ top: where === 'start' ? 0 : el.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  // Bring one preview row to the middle of the panel. The position comes from the row table rather
  // than from the document: rows outside the window are not there to be measured, and the row being
  // scrolled to only enters the document once the scroll position has moved. Only the vertical
  // position moves here, so stepping through errors never shifts the code sideways.
  const scrollExpandedToRow = (line: number) => {
    const sc = overlayPanelRef.current;
    if (!sc) return;
    const index = Math.max(0, Math.min(previewRows.length - 1, line));
    const top = rowTop(expandedOffsets, index) + EXPANDED_PAD.top;
    const noteH = noteHeights[`e:${index}`] ?? 0;
    // Centre the line itself; if that would leave its explanation below the fold, come down just
    // far enough to keep the pair together.
    let target = top - Math.max(0, (sc.clientHeight - lineH) / 2);
    const keepNote = top + lineH + noteH + 6 - sc.clientHeight;
    if (keepNote > target) target = keepNote;
    const max = Math.max(
      0,
      rowTop(expandedOffsets, previewRows.length) + EXPANDED_PAD.top + EXPANDED_PAD.bottom - sc.clientHeight
    );
    const clamped = Math.max(0, Math.min(max, target));
    sc.scrollTop = clamped;
    setExpandedTop(clamped);
  };

  const toggleErrorNav = () => {
    if (errorNav) {
      setErrorNav(false);
      return;
    }
    if (previewIssues.length === 0) return;
    setErrorNav(true);
    setErrorPos(0);
    scrollExpandedToRow(previewIssues[0].line);
  };

  const stepError = (dir: 1 | -1) => {
    const total = previewIssues.length;
    if (total === 0) return;
    // Wraps: past the last error comes the first, and before the first comes the last.
    const next = (errorPos + dir + total) % total;
    setErrorPos(next);
    scrollExpandedToRow(previewIssues[next].line);
  };

  const runSearch = () => {
    // The warning navigation gives the arrows up for the length of the search, so the counter and
    // the arrows always mean one thing.
    setErrorNav(false);
    setSearchPos(0);
    // A term of only spaces is not a search: untrimmed it would mark every space in the file.
    setSearchTerm((searchInputRef.current?.value ?? '').trim());
    // The window is cut at the first hit in the same render as its marks, so the run lands in one
    // render instead of drawing the old window and then jumping away from it.
    setSearchJumpSeq((seq) => (seq ?? 0) + 1);
  };

  const openSearch = () => {
    setSearchOpen(true);
    setSearchPos(0);
    if (!overlayOpen) {
      searchOpenedPreview.current = true;
      openOverlay();
    }
  };

  const closeSearch = () => {
    const restore = searchOpenedPreview.current;
    searchOpenedPreview.current = false;
    setSearchOpen(false);
    setSearchTerm('');
    setSearchPos(0);
    if (searchInputRef.current) searchInputRef.current.value = '';
    if (restore && overlayOpen) closeOverlay();
  };

  const toggleSearch = () => (searchOpen ? closeSearch() : openSearch());

  // See useDialog above: the innermost open layer takes the Escape.
  const handleDialogEscape = () => {
    if (searchOpen) closeSearch();
    else if (overlayOpen) closeOverlay();
    else onClose();
  };

  const stepSearch = (dir: 1 | -1) => {
    const total = searchHits.length;
    if (total === 0) return;
    setSearchPos((pos) => (pos + dir + total) % total);
  };

  // Bring the current hit into view: its row is centred, and a hit that falls off the side of a
  // long line scrolls the panel sideways just far enough to show it, clear of the number column.
  //
  // The row comes from the row table, so it can be scrolled to before it is in the document. The
  // sideways position is read off the hit's own boxes once it is: a character offset times a
  // character width is only true for monospace text, and the Arabic runs of a translation are laid
  // out right to left in a fallback font, so a hit inside one is nowhere near where that puts it.
  const searchFrame = useRef<number | null>(null);
  const alignHitX = (sc: HTMLElement, hit: SearchHit, attempt: number) => {
    const els = sc.querySelectorAll<HTMLElement>(`[data-search-hit="${hit.index}"]`);
    const scRect = sc.getBoundingClientRect();
    const codeStart = GUTTER_INSET + gutterW;
    let left: number;
    let right: number;
    if (els.length > 0) {
      left = Infinity;
      right = -Infinity;
      els.forEach((el) => {
        const r = el.getBoundingClientRect();
        left = Math.min(left, sc.scrollLeft + (r.left - scRect.left));
        right = Math.max(right, sc.scrollLeft + (r.right - scRect.left));
      });
    } else if (attempt < 3) {
      // The render that brings the row in has not landed yet: look again next frame.
      searchFrame.current = window.requestAnimationFrame(() => {
        searchFrame.current = null;
        alignHitX(sc, hit, attempt + 1);
      });
      return;
    } else if (charW > 0) {
      // Last resort, right for Latin text only.
      left = codeStart + hit.start * charW;
      right = codeStart + hit.end * charW;
    } else {
      return;
    }
    const clearOfNumbers = sc.scrollLeft + codeStart + 8;
    const rightEdge = sc.scrollLeft + sc.clientWidth - 16;
    if (left < clearOfNumbers) sc.scrollLeft = Math.max(0, sc.scrollLeft + (left - clearOfNumbers));
    else if (right > rightEdge) sc.scrollLeft = sc.scrollLeft + (right - rightEdge);
  };
  const scrollToSearchHit = (hit: SearchHit | undefined) => {
    const sc = overlayPanelRef.current;
    if (!sc || !hit) return;
    scrollExpandedToRow(hit.line);
    if (searchFrame.current !== null) window.cancelAnimationFrame(searchFrame.current);
    searchFrame.current = window.requestAnimationFrame(() => {
      searchFrame.current = null;
      alignHitX(sc, hit, 0);
    });
  };

  // The panel follows the search position, and the bar takes the focus as soon as it is there.
  useEffect(() => {
    if (!searchNav) return;
    scrollToSearchHit(searchHits[Math.min(searchPos, searchHits.length - 1)]);
    return () => {
      if (searchFrame.current !== null) window.cancelAnimationFrame(searchFrame.current);
      searchFrame.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchHits, searchPos, searchNav]);

  useLayoutEffect(() => {
    if (!searchOpen) return;
    const el = searchInputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [searchOpen, overlayOpen]);

  // The expanded panel keeps the preview's own habit: the thumb only shows while it is scrolling.
  const handleExpandedScroll = () => {
    if (searchJumpSeq !== null && searchJumpSeq !== landedJumpSeq) setLandedJumpSeq(searchJumpSeq);
    trackScroll('e', overlayPanelRef.current, setExpandedTop);
    if (collapsePending.current || expandPending.current) {
      setExpandedScrolling(false);
      return;
    }
    setExpandedScrolling(true);
    if (expandedScrollTimer.current) window.clearTimeout(expandedScrollTimer.current);
    expandedScrollTimer.current = window.setTimeout(() => setExpandedScrolling(false), 700);
  };

  if (!isOpen) return null;

  const makeZip = () => makeZipBlob([{ path: 'strings.xml', content: generatedXml }]);

  const zipName = exportZipName(project);

  const runSave = async (action: 'save' | 'share') => {
    if (exportBlocked || saveState === 'working') return;
    setSaveState('working');
    try {
      const blob = await makeZip();
      if (action === 'save') {
        const where = await saveToDevice(blob, zipName);
        // Falling back to the share sheet needs no status line; the sheet itself is the feedback.
        setSaveState(where === 'shared' ? 'idle' : where);
      } else {
        // A browser that cannot share the file downloads it instead; the share sheet needs no status line.
        const outcome = await shareFile(blob, zipName);
        setSaveState(outcome === 'downloaded' ? 'download' : 'idle');
      }
    } catch (err) {
      // Dismissing the share UI is never an error.
      if ((err as { name?: string } | null)?.name === 'AbortError') {
        setSaveState('idle');
        return;
      }
      setSaveState(action === 'share' ? 'share-error' : 'error');
    }
  };

  const handleDownload = () => {
    void runSave('save');
  };

  const handleShare = () => {
    void runSave('share');
  };

  // Copying is the reader's own action on what is already on screen, so it never waits for the
  // warnings acknowledgement. Download and share do: that file leaves the app.
  const handleCopy = () => {
    void copyTextToClipboard(generatedXml).then((ok) => {
      // The tick is the only report a copy gets, so it is only shown for a copy that happened.
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  // Counts for filter pills and summary. A translatable="false" item is never work and never exported, so
  // it counts nowhere here.
  const countableItems = translatableItems(project.items);
  const totalCount = countableItems.length;
  const translatedCount = countableItems.filter((i) => i.status === 'translated').length;
  const untranslatedCount = countableItems.filter((i) => i.status === 'untranslated').length;
  const reviewCount = countableItems.filter((i) => i.status === 'needs_review').length;
  const aiCount = countableItems.filter(
    (i) => i.status !== 'untranslated' && i.translationSource === 'ai'
  ).length;
  const manualCount = countableItems.filter(
    (i) => i.status !== 'untranslated' && i.translationSource !== 'ai'
  ).length;

  // Describe active filter for badge
  const activeFilterParts: string[] = [];
  if (activeFilterStatus === 'untranslated') {
    activeFilterParts.push(t('untranslated'));
  } else if (activeFilterStatus === 'translated') {
    activeFilterParts.push(t('translated'));
  } else if (activeFilterStatus === 'needs_review') {
    activeFilterParts.push(t('needs_review'));
  }

  if (activeSourceFilter === 'ai') {
    activeFilterParts.push(t('ai_translated'));
  } else if (activeSourceFilter === 'manual') {
    activeFilterParts.push(t('manual_input'));
  }

  if (searchQuery.trim()) activeFilterParts.push(`"${searchQuery.trim()}"`);

  const activeFilterLabel =
    activeFilterParts.length > 0
      ? activeFilterParts.join(' • ')
      : t('all_strings');

  // The squeezed panel and the expanded layer have to put the code on one x. The layer's box starts
  // overlayRowInset further left and carries the number column beside the code, so the panel's own
  // left padding gives that difference back; the layer's padding animates from GUTTER_INSET down to
  // this same value, which keeps the code's left edge still for the whole motion.
  const codeInset = Math.max(0, GUTTER_INSET + gutterW - overlayRowInset);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 overflow-hidden">
      {/* Material 3 Dialog Container */}
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="ExportModal-title" tabIndex={-1} className="outline-none w-full max-w-2xl bg-white dark:bg-[#1E1F20] rounded-3xl m3-elevation-3 border border-slate-200/80 dark:border-slate-800/80 overflow-hidden flex flex-col my-0 max-h-[calc(100dvh-2rem)] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-6 pb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div>
              <h2 data-i18n id="ExportModal-title" className="text-lg font-semibold text-slate-900 dark:text-white">
                {t('export_android_strings_xml')}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {options.onlyMatchingFilter
                  ? t('exporting_of_strings', filteredItems.length, totalCount, activeFilterLabel)
                  : t('production_ready_resource_file_of', translatedCount, totalCount)}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label={t('close')}
            onClick={onClose}
            className="p-2 rounded-full text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer m3-state-layer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Content */}
        <div id="export-preview-body" ref={bodyRef} className="relative flex-1 min-h-0 flex flex-col">
        <div className="export-content-cut-l flex-1 min-h-0 flex flex-col">
        <div ref={listRef} inert={overlayOpen} className="export-content-cut-r px-6 pt-2 space-y-4 flex-1 overflow-y-auto">
          {/* Export Settings */}
          <div className="bg-slate-50/60 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-200/70 dark:border-slate-800/80 space-y-3">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-slate-500" />
              <span data-i18n>{t('export_options')}</span>
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <label
                  className={`flex items-center gap-2 text-slate-700 dark:text-slate-300 ${
                    fallbackForcedByFilter ? 'cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <input
                    id="export-fallback-toggle"
                    type="checkbox"
                    checked={effectiveFallbackToSource}
                    aria-disabled={fallbackForcedByFilter || undefined}
                    aria-describedby={fallbackForcedByFilter ? 'export-fallback-forced' : undefined}
                    onChange={(e) => {
                      if (fallbackForcedByFilter) {
                        // The filter decides here: put the box back the way the export runs.
                        e.target.checked = true;
                        return;
                      }
                      setOptions({ ...options, fallbackToSource: e.target.checked });
                    }}
                    onKeyDown={(e) => {
                      if (fallbackForcedByFilter && (e.key === ' ' || e.key === 'Enter')) e.preventDefault();
                    }}
                    className={`rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] ${
                      fallbackForcedByFilter ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                    }`}
                  />
                  <span data-i18n>
                    {t('fallback_to_english_for_untranslated', sourceLangLabel(project.sourceLang, isAr))}
                  </span>
                </label>
                {fallbackForcedByFilter ? (
                  <p id="export-fallback-forced" className="mt-1 ps-6 text-xs leading-snug text-slate-500 dark:text-slate-400">
                    {t('fallback_forced_by_untranslated_filter')}
                  </p>
                ) : (
                  !effectiveFallbackToSource &&
                  hasStringArray && (
                    <p id="export-array-keeps-items" className="mt-1 ps-6 text-xs leading-snug text-slate-500 dark:text-slate-400">
                      {t('array_keeps_items_without_fallback')}
                    </p>
                  )
                )}
              </div>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.autoEscapeApostrophes}
                  onChange={(e) => setOptions({ ...options, autoEscapeApostrophes: e.target.checked })}
                  className="rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] cursor-pointer"
                />
                <span data-i18n>
                  {t('auto_escape_apostrophes_for_aapt2')}
                </span>
              </label>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.includeComments}
                  onChange={(e) => setOptions({ ...options, includeComments: e.target.checked })}
                  className="rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] cursor-pointer"
                />
                <span data-i18n>{t('include_comments')}</span>
              </label>
            </div>

            {/* Active Filter Export Option */}
            <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-700/70 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    id="export-only-matching-filter-checkbox"
                    type="checkbox"
                    checked={Boolean(options.onlyMatchingFilter)}
                    onChange={(e) =>
                      setOptions({ ...options, onlyMatchingFilter: e.target.checked })
                    }
                    className="rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] cursor-pointer"
                  />
                  <span data-i18n>
                    {t('export_only_strings_matching_active')}
                  </span>
                </label>

                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#D3E3FD]/80 text-[#041E49] dark:bg-[#0842A0]/70 dark:text-white tabular-nums">
                  <Filter className="w-3 h-3" />
                  <span>
                    {activeFilterLabel}: {filteredItems.length}/{totalCount}
                  </span>
                </span>
              </div>

              {/* Quick Filter Selector Pills synced with Active Filter */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: t('all'), count: totalCount },
                    ...(untranslatedCount > 0
                      ? [
                          {
                            id: 'untranslated',
                            label: t('untranslated'),
                            count: untranslatedCount,
                          },
                        ]
                      : []),
                    ...(translatedCount > 0
                      ? [
                          {
                            id: 'translated',
                            label: t('translated'),
                            count: translatedCount,
                          },
                        ]
                      : []),
                    ...(reviewCount > 0
                      ? [
                          {
                            id: 'needs_review',
                            label: t('needs_review'),
                            count: reviewCount,
                          },
                        ]
                      : []),
                  ] as const
                ).map((chip) => {
                  const isSelected =
                    activeFilterStatus === chip.id && activeSourceFilter === 'all';
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        setFilterStatus(chip.id as FilterStatus);
                        setSourceFilter('all');
                        setOptions((prev) => ({
                          ...prev,
                          onlyMatchingFilter: chip.id !== 'all' ? true : prev.onlyMatchingFilter,
                        }));
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#0B57D0] text-white dark:bg-[#A8C7FA] dark:text-[#062E6F]'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{chip.label}</span>
                      <span className="tabular-nums">({chip.count})</span>
                    </button>
                  );
                })}

                {(
                  [
                    ...(aiCount > 0
                      ? [{ id: 'ai' as SourceFilter, label: t('ai_translated'), count: aiCount }]
                      : []),
                    ...(manualCount > 0
                      ? [{ id: 'manual' as SourceFilter, label: t('manual_input'), count: manualCount }]
                      : []),
                  ]
                ).map((srcChip) => {
                  const isSelected = activeSourceFilter === srcChip.id;
                  return (
                    <button
                      key={srcChip.id}
                      type="button"
                      onClick={() => {
                        const nextSource = activeSourceFilter === srcChip.id ? 'all' : srcChip.id;
                        setSourceFilter(nextSource);
                        if (nextSource !== 'all') {
                          setFilterStatus('all');
                          setOptions((prev) => ({ ...prev, onlyMatchingFilter: true }));
                        }
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#1EB996] text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{srcChip.label}</span>
                      <span className="tabular-nums">({srcChip.count})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Live XML Preview */}
          <div className="space-y-1.5">
            <div id="export-preview-header-row" ref={flowRowRef} className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              {!searchOpen && (
                <span data-i18n className="font-semibold text-slate-700 dark:text-slate-300">
                  {t('live_preview')}
                </span>
              )}
              <div className="flex items-center" style={{ gap: CONTROL_GAP }}>
              <button
                type="button"
                id="export-preview-search-btn"
                onClick={toggleSearch}
                aria-pressed={searchOpen}
                aria-label={t(searchOpen ? 'clear_search' : 'search_in_preview')}
                title={t(searchOpen ? 'clear_search' : 'search_in_preview')}
                className={`inline-flex h-3.5 w-3.5 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
              >
                {searchOpen ? <X className="h-3.5 w-3.5" /> : <Search className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                id="export-preview-expand-btn"
                onClick={() => (overlayOpen ? closeOverlay() : openOverlay())}
                aria-expanded={overlayOpen}
                aria-label={overlayOpen ? t('collapse_preview') : t('expand_preview')}
                title={overlayOpen ? t('collapse_preview') : t('expand_preview')}
                className={`relative inline-flex h-3.5 w-3.5 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
              >
                <Maximize2
                  className={`absolute inset-0 h-3.5 w-3.5${reduceMotion ? '' : ' transition-all duration-200'} ${iconExpanded ? 'rotate-90 scale-50 opacity-0' : 'rotate-0 scale-100 opacity-100'}`}
                />
                <Minimize2
                  className={`absolute inset-0 h-3.5 w-3.5${reduceMotion ? '' : ' transition-all duration-200'} ${iconExpanded ? 'rotate-0 scale-100 opacity-100' : '-rotate-90 scale-50 opacity-0'}`}
                />
              </button>
              <button
                type="button"
                id="export-preview-copy-btn"
                onClick={handleCopy}
                aria-label={copied ? t('copied') : t('copy_raw_xml')}
                title={copied ? t('copied') : t('copy_raw_xml')}
                className={`inline-flex items-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
              </div>
            </div>

            <div className="relative">
              <div
                id="export-preview-collapsed"
                ref={previewRef}
                onScroll={handlePreviewScroll}
                dir="ltr"
                tabIndex={0}
                role="region"
                aria-label={t('xml_preview')}
                // No scroll anchoring: the row table and the scroll position are kept in step by hand.
                style={{ paddingLeft: codeInset, overflowAnchor: 'none' }}
                className={`xml-preview h-60 shrink-0 overflow-y-auto rounded-2xl border p-4 font-mono text-[11px] leading-relaxed select-all${previewScrolling ? ' is-scrolling' : ''}`}
              >
                {/* Measured, never seen: gives the number column its exact width. It lives here, in
                    the panel that is always mounted, so the width is known before the preview opens. */}
                <div aria-hidden="true" className="pointer-events-none invisible h-0 w-0 overflow-hidden">
                  <pre ref={gutterRef} className="preview-gutter w-max whitespace-pre pe-1 text-left">
                    {widestLineNumber}
                  </pre>
                </div>
                {/* One row per line, so a line that carries a problem wears the same tint and the
                    same bar the expanded preview gives it. No numbers and no explanation rows here:
                    the panel keeps its height and the code keeps its place. */}
                <div
                  data-preview-content="1"
                  className="preview-rows w-max"
                  dir="ltr"
                  style={codeWidth > 0 ? { minWidth: codeWidth } : undefined}
                >
                  {/* Only the rows the panel can show are in the document; the two spacers stand in
                      for the rest, so a thousand-line file costs what a ten-line one costs. */}
                  {collapsedWindow.top > 0 && (
                    <div aria-hidden="true" data-preview-spacer="top" style={{ height: collapsedWindow.top }} />
                  )}
                  {collapsedRows.slice(collapsedWindow.start, collapsedWindow.end).map((row) => (
                    <CollapsedPreviewRow
                      key={row.index}
                      row={row}
                      lineH={lineH}
                      indent={row.indent * charW}
                      noteWidth={Math.max(MIN_NOTE_WIDTH, collapsedBox.width - codeInset - 16)}
                    />
                  ))}
                  {collapsedWindow.bottom > 0 && (
                    <div aria-hidden="true" data-preview-spacer="bottom" style={{ height: collapsedWindow.bottom }} />
                  )}
                </div>
              </div>
              {previewAtEnd && <span aria-hidden="true" className="xml-preview-corner" />}
            </div>
          </div>

        </div>
        </div>

        {/* Footer Actions */}

        {blockingIssues.length > 0 && (
          <div
            role="alert"
            inert={overlayOpen}
            className="mx-6 mt-4 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"
          >
            <button
              type="button"
              onClick={() => setWarningExpanded((v) => !v)}
              aria-expanded={warningExpanded}
              className="w-full flex items-center justify-between gap-2 font-semibold cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span data-i18n>
                  {t('placeholder_tag_error_s_may', blockingIssues.length)}
                </span>
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 transition-transform ${warningExpanded ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
            {warningExpanded && (
              <>
                <ul className="mt-2 space-y-0.5 ps-5 list-disc">
                  {blockingIssues.slice(0, 5).map((iss) => (
                    <li key={iss.id}>
                      <span className="font-mono">{iss.itemName}</span>: {isAr ? iss.messageAr : iss.messageEn}
                    </li>
                  ))}
                  {blockingIssues.length > 5 && (
                    <li data-i18n>{t('and_more', blockingIssues.length - 5)}</li>
                  )}
                </ul>
                <label className="mt-2 flex items-center gap-2 cursor-pointer select-none">
                  <input
                    id="export-allow-broken"
                    type="checkbox"
                    checked={allowBroken}
                    onChange={(e) => setAllowBroken(e.target.checked)}
                    className="w-4 h-4 accent-rose-600"
                  />
                  <span data-i18n>{t('i_understand_the_risk_export')}</span>
                </label>
              </>
            )}
          </div>
        )}

        {/* Expanded preview: the same panel laid over the body, between the dialog's header and its
            footer, with the two jump arrows at the bottom left and the collapse handle at the
            bottom centre. */}
        {overlayOpen && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 bg-white dark:bg-[#1E1F20]"
            style={{
              opacity: backdropShown ? 1 : 0,
              transition: reduceMotion ? 'none' : `opacity ${OVERLAY_MS}ms ${OVERLAY_EASE}`,
            }}
          />
        )}
        {overlayOpen && overlayRect && (
          <div
            id="export-preview-overlay"
            ref={overlayRef}
            onTransitionEnd={handleOverlayTransitionEnd}
            className="absolute z-30 flex flex-col bg-white dark:bg-[#1E1F20]"
            style={{
              top: overlayRect.top,
              left: overlayRect.left,
              width: overlayRect.width,
              height: overlayRect.height,
              transition: overlayAnimating
                ? `top ${OVERLAY_MS}ms ${OVERLAY_EASE}, left ${OVERLAY_MS}ms ${OVERLAY_EASE}, width ${OVERLAY_MS}ms ${OVERLAY_EASE}, height ${OVERLAY_MS}ms ${OVERLAY_EASE}`
                : 'none',
            }}
          >
            <div
              className="flex shrink-0 items-center justify-between pb-1.5 text-xs text-slate-600 dark:text-slate-400"
              style={{
                marginInline: Math.max(0, overlayRowInset - overlayRect.left),
                transition: overlayAnimating
                  ? `margin-inline ${OVERLAY_MS}ms ${OVERLAY_EASE}`
                  : 'none',
              }}
            >
              {searchOpen ? (
                <div
                  className="flex min-w-0 flex-1 items-center gap-2 border-b border-slate-300 pb-0.5 dark:border-slate-600"
                  style={{ marginInlineEnd: CONTROL_GAP }}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {/* The run button sits at the far end of the bar from the X, so the two are never
                        under the same finger. */}
                    <button
                      type="button"
                      id="export-preview-search-run"
                      onClick={runSearch}
                      aria-label={t('run_search')}
                      title={t('run_search')}
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-[#0B57D0] dark:hover:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                    >
                      <Search className="h-3.5 w-3.5" />
                    </button>
                    <input
                      ref={searchInputRef}
                      id="export-preview-search-input"
                      type="text"
                      inputMode="search"
                      dir="auto"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t('search_in_preview_placeholder')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          runSearch();
                        }
                      }}
                      className="min-w-0 flex-1 bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400 dark:text-slate-200"
                    />
                  </div>
                  {/* The X sits inside the same underline as the field, so the rule runs the whole
                      width of the search row and stops before the panel's own buttons. */}
                  <button
                    type="button"
                    id="export-preview-search-btn-expanded"
                    onClick={toggleSearch}
                    aria-pressed
                    aria-label={t('clear_search')}
                    title={t('clear_search')}
                    className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <span data-i18n className="font-semibold text-slate-700 dark:text-slate-300">
                  {t('live_preview')}
                </span>
              )}
              <div className="flex items-center" style={{ gap: CONTROL_GAP }}>
                {!searchOpen && (
                  <button
                    type="button"
                    id="export-preview-search-btn-expanded"
                    onClick={toggleSearch}
                    aria-label={t('search_in_preview')}
                    title={t('search_in_preview')}
                    className={`inline-flex h-3.5 w-3.5 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  id="export-preview-collapse-btn"
                  onClick={closeOverlay}
                  aria-label={t('collapse_preview')}
                  title={t('collapse_preview')}
                  className={`relative inline-flex h-3.5 w-3.5 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                >
                  <Maximize2
                    className={`absolute inset-0 h-3.5 w-3.5${reduceMotion ? '' : ' transition-all duration-200'} ${iconExpanded ? 'rotate-90 scale-50 opacity-0' : 'rotate-0 scale-100 opacity-100'}`}
                  />
                  <Minimize2
                    className={`absolute inset-0 h-3.5 w-3.5${reduceMotion ? '' : ' transition-all duration-200'} ${iconExpanded ? 'rotate-0 scale-100 opacity-100' : '-rotate-90 scale-50 opacity-0'}`}
                  />
                </button>
                <button
                  type="button"
                  id="export-preview-copy-btn-expanded"
                  onClick={handleCopy}
                  aria-label={copied ? t('copied') : t('copy_raw_xml')}
                  title={copied ? t('copied') : t('copy_raw_xml')}
                  className={`inline-flex items-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div
              id="export-preview-expanded"
              dir="ltr"
              className="xml-preview flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border"
            >
              {/* The scrolling area ends above the control strip, so the jump arrows and the handle
                  never sit on a line of code or on a line number at any scroll position. */}
              <div
                id="export-preview-scroller"
                ref={overlayPanelRef}
                tabIndex={0}
                role="region"
                aria-label={t('xml_preview')}
                onScroll={handleExpandedScroll}
                // The code's left edge has to stay on one x for the whole motion: the layer's own
                // left edge travels from the squeezed panel's inset out to the body's edge while the
                // number column grows beside the code, so the padding takes back exactly what those
                // two add, on the same curve. No scroll anchoring either: while the layer shrinks the
                // browser would keep the code pinned to the bottom and slide it up under the panel.
                style={{
                  paddingLeft: gutterShown ? GUTTER_INSET : codeInset,
                  overflowAnchor: 'none',
                  transition: overlayAnimating ? `padding-left ${OVERLAY_MS}ms ${OVERLAY_EASE}` : 'none',
                }}
                className={`xml-preview flex-1 min-h-0 overflow-x-auto overflow-y-auto p-4 pb-2 font-mono text-[11px] leading-relaxed select-all${expandedScrolling ? ' is-scrolling' : ''}`}
              >
                <div
                  data-preview-content="1"
                  className="w-max"
                  dir="ltr"
                  style={codeWidth > 0 ? { minWidth: gutterW + codeWidth } : undefined}
                >
                  {expandedWindow.top > 0 && (
                    <div aria-hidden="true" data-preview-spacer="top" style={{ height: expandedWindow.top }} />
                  )}
                  {previewRows.slice(expandedWindow.start, expandedWindow.end).map((row) => {
                    const rowHits = hitsByLine.get(row.index);
                    return (
                      <PreviewCodeRow
                        key={row.index}
                        row={row}
                        gutterW={gutterW}
                        gutterShown={gutterShown}
                        animating={overlayAnimating}
                        hits={rowHits}
                        // Only a row that carries a hit needs to know which one is current: the
                        // others keep their props, so stepping through hits redraws two rows.
                        activeHit={rowHits ? activeHit : -1}
                        current={errorNav && previewIssues[errorPos]?.line === row.index}
                        lineH={lineH}
                        indent={row.indent * charW}
                        noteWidth={Math.max(
                          MIN_NOTE_WIDTH,
                          expandedBox.width - (gutterShown ? GUTTER_INSET : codeInset) - gutterW - 16
                        )}
                      />
                    );
                  })}
                  {expandedWindow.bottom > 0 && (
                    <div aria-hidden="true" data-preview-spacer="bottom" style={{ height: expandedWindow.bottom }} />
                  )}
                </div>
              </div>

              <div
                dir="ltr"
                className="relative flex shrink-0 items-center justify-between overflow-hidden px-2"
                style={{
                  height: stripOpen ? STRIP_H : 0,
                  opacity: controlsShown ? 1 : 0,
                  transform: controlsShown ? 'translateY(0)' : 'translateY(8px)',
                  transition: overlayAnimating
                    ? `height ${OVERLAY_MS}ms ${OVERLAY_EASE}, opacity ${STRIP_MS}ms ${OVERLAY_EASE} ${controlsShown ? STRIP_IN_DELAY : 0}ms, transform ${STRIP_MS}ms ${OVERLAY_EASE} ${controlsShown ? STRIP_IN_DELAY : 0}ms`
                    : 'none',
                }}
              >
                <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  id="export-preview-top"
                  onClick={() => (searchNav ? stepSearch(-1) : errorNav ? stepError(-1) : scrollExpandedTo('start'))}
                  aria-label={t(searchNav ? 'go_to_previous_result' : errorNav ? 'go_to_previous_error' : 'scroll_preview_to_start')}
                  title={t(searchNav ? 'go_to_previous_result' : errorNav ? 'go_to_previous_error' : 'scroll_preview_to_start')}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-white/10 cursor-pointer"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  id="export-preview-bottom"
                  onClick={() => (searchNav ? stepSearch(1) : errorNav ? stepError(1) : scrollExpandedTo('end'))}
                  aria-label={t(searchNav ? 'go_to_next_result' : errorNav ? 'go_to_next_error' : 'scroll_preview_to_end')}
                  title={t(searchNav ? 'go_to_next_result' : errorNav ? 'go_to_next_error' : 'scroll_preview_to_end')}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-white/10 cursor-pointer"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
                {searchActive ? (
                  <span
                    id="export-preview-search-pos"
                    role="status"
                    aria-live="polite"
                    className="ms-1 text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-200"
                  >
                    {searchNav ? searchPos + 1 : 0}/{searchHits.length}
                  </span>
                ) : errorNav && previewIssues.length > 0 ? (
                  <span
                    id="export-preview-error-pos"
                    className="ms-1 text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-200"
                  >
                    {errorPos + 1}/{previewIssues.length}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                id="export-preview-handle"
                aria-label={t('drag_handle_to_collapse')}
                title={t('drag_handle_to_collapse')}
                onPointerDown={onHandleDown}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={onHandleUp}
                className="absolute left-1/2 flex h-6 w-16 -translate-x-1/2 touch-none items-center justify-center cursor-grab active:cursor-grabbing"
              >
                <span className="h-1 w-[22px] rounded-full bg-slate-400 dark:bg-white" />
              </button>
              {previewIssues.length > 0 && !searchActive && (
                <div className="flex items-center gap-2">
                  <span
                    id="export-preview-error-count"
                    className="text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-200"
                  >
                    {previewIssues.length}
                  </span>
                  <button
                    type="button"
                    id="export-preview-errors-btn"
                    aria-pressed={errorNav}
                    aria-label={t('preview_errors')}
                    title={t('preview_errors')}
                    onClick={toggleErrorNav}
                    className="inline-flex h-6 w-6 items-center justify-center cursor-pointer"
                  >
                    <span
                      className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] border ${
                        errorNav ? 'border-red-600/80' : 'border-transparent'
                      }`}
                    >
                      <TriangleAlert className="h-3 w-3 text-red-600" aria-hidden="true" />
                    </span>
                  </button>
                </div>
              )}
              </div>
            </div>
          </div>
        )}
        </div>

        <div className="p-6 pt-4">
          {(saveState === 'documents' || saveState === 'download' || saveState === 'error' || saveState === 'share-error') && (
            <p
              role="status"
              className={`mb-2 text-xs ${
                saveState === 'error' || saveState === 'share-error' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {saveState === 'documents' && t('saved_to_documents', zipName)}
              {saveState === 'download' && t('downloaded_zip', zipName)}
              {saveState === 'error' && t('could_not_save_zip')}
              {saveState === 'share-error' && t('could_not_share_zip')}
            </p>
          )}
          <div className="flex items-center justify-between">
            <button
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
            >
              {tb('close')}
            </button>

            <div className="flex items-center gap-2">
              <button
                id="export-copy-btn"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition cursor-pointer m3-state-layer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>
                  {copied
                    ? t('copied_2')
                    : t('copy_xml')}
                </span>
              </button>
              <button
                onClick={handleShare}
                disabled={exportBlocked || saveState === 'working'}
                id="export-share-btn"
                aria-label={t('share')}
                title={t('share')}
                className="disabled:opacity-40 disabled:pointer-events-none inline-flex items-center justify-center w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition cursor-pointer m3-state-layer"
              >
                <Share2 className="w-4 h-4" />
              </button>
              <button
                onClick={handleDownload}
                disabled={exportBlocked || saveState === 'working'}
                aria-disabled={exportBlocked || saveState === 'working'}
                id="export-save-btn"
                className="disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:hover:bg-[#82AAFA] text-white dark:text-[#062E6F] text-xs font-semibold shadow-xs transition cursor-pointer m3-state-layer"
              >
                <Download className="w-4 h-4" />
                <span data-i18n>{t('save')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
