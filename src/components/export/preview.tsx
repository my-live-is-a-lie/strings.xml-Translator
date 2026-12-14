// The preview's own line renderers: the token splitter that carries a warning mark and a search hit,
// and the three row components the dialog draws. They take everything they show as props, so moving
// them here changes nothing about what the preview looks like.
import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { isolateRuns, tokenClassName, type Token as XmlToken } from '../HighlightedXml';
import type { SearchHit } from '../../utils/xml/previewLines';
import type { PreviewIssue } from './overlayGeometry';
import { BAR_W, GUTTER_GAP, OVERLAY_EASE, OVERLAY_MS } from './overlayGeometry';

// The overlay's timing and gutter numbers belong to overlayGeometry, which every overlay piece reads.
// They are re-exported here so a row that needs one does not import from two places.
export { OVERLAY_MS, OVERLAY_EASE, GUTTER_GAP, BAR_W };

export type PreviewRowData = {
  index: number;
  tokens: XmlToken[];
  issues: PreviewIssue[];
  marks: string[];
  note: string;
  missing: boolean;
  chars: number;
  indent: number;
};

export type TokenPart = { text: string; bad: boolean; hit: number | null };

// One pass over a token's own characters. A QA mark and a search hit both cut the token into
// pieces, and each piece carries whichever of the two covers it; the characters themselves are
// never touched, so selection, copy and the exported file stay exactly as they were.
export const splitToken = (value: string, start: number, marks: string[], hits?: SearchHit[]): TokenPart[] => {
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

export const hitClass = (hit: number | null, activeHit?: number) =>
  hit === null ? '' : hit === activeHit ? ' preview-search-hit is-current' : ' preview-search-hit';
export const hitAttr = (hit: number | null) => (hit === null ? undefined : { 'data-search-hit': hit });

// Colour a line's tokens, wrapping only the offending token so the underline lands on it and
// nowhere else. A value (a text token) is laid out as one paragraph of its own direction, so an
// Arabic value reads as one sentence and the technical runs inside it keep their logical places;
// the tags and attributes around it stay isolated LTR. Every branch returns the characters the
// tokenizer produced, in the order it produced them.
export const renderTokens = (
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
export const PreviewNote = ({ text, indent, noteWidth }: { text: string; indent: number; noteWidth: number }) => {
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
export const PreviewCodeRow = React.memo(function PreviewCodeRow({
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
export const CollapsedPreviewRow = React.memo(function CollapsedPreviewRow({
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
