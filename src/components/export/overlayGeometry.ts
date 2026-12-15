// The overlay's layout numbers and the measuring helpers they are used with, kept apart from the dialog
// that uses them so the dialog file stays under the line ceiling. Nothing here holds state.
export type OverlayRect = { top: number; left: number; width: number; height: number };

// One problem, resolved onto the line of the preview it belongs to. Display only.
export type PreviewIssue = {
  id: string;
  line: number;
  tokens: string[];
  missing: boolean;
  message: string;
};

// Air between the row's three controls. At 14px the X, the expand and the copy button are far
// enough apart that a thumb aimed at one does not land on its neighbour.
export const CONTROL_GAP = 14;
// The icons are 14px, well under a thumb. This stretches each button's tap area 6px past the icon
// on every side (26px, above the 24px WCAG 2.5.8 minimum) without moving anything: the stretch is an
// invisible pseudo-element, and the 14px gap leaves room for neighbours not to overlap.
export const HIT_AREA = "relative after:absolute after:-inset-1.5 after:content-['']";

// One code line's height until the panel reports its own (11px text with leading-relaxed).
export const FALLBACK_LINE_H = 18;
// The narrowest an explanation is allowed to get before it wraps into a column too thin to read.
export const MIN_NOTE_WIDTH = 90;
// The preview's leading, which is the `leading-relaxed` class both panels carry (Tailwind: 1.625).
// Only used when a browser reports `line-height: normal`, but it has to move with that class: a
// different leading there would make this fallback quietly wrong.
export const LEADING = 1.625;
// The panels' own padding (`p-4`, and `pb-2` on the expanded one) scrolls with the rows, so the row
// table starts this far into the scroll range and ends this far before its end.
export const COLLAPSED_PAD = { top: 16, bottom: 16 };
export const EXPANDED_PAD = { top: 16, bottom: 8 };

// The expanded preview travels between two boxes at the same speed, so the row above it and the
// panel inside it stay in step while the layer grows over the dialog body.
// The preview travels a long way, so the motion is short and front-loaded: most of the distance is
// covered in the first third and the rest eases out, which reads as quick rather than abrupt.
export const OVERLAY_MS = 240;
export const OVERLAY_EASE = 'cubic-bezier(0.05, 0.7, 0.1, 1)';
export const OVERLAY_MIN_HEIGHT = 150;
// The line numbers keep the panel's own left margin, and the code follows the digits straight after
// them: the cell is exactly as wide as the widest number plus the 4px the bar needs.
export const GUTTER_INSET = 16;
// Right padding of a gutter cell (pe-1): the gap between the number and the code.
export const GUTTER_GAP = 4;
// Width of the bar an error line wears between its number and its code.
export const BAR_W = 3;
// The gutter and the bottom controls move as part of the same motion. The gutter keeps the panel's
// full timing so the code slides back in step with the shrinking panel; the controls leave faster
// than the panel, so they are gone before the code reaches them.
export const STRIP_MS = 150;
export const STRIP_IN_DELAY = 60;
// The strip's own box travels with the panel: it gives its height back to the code as the panel
// collapses and takes it again as the panel opens. Without that the code keeps a strip-sized gap
// above the bottom edge for the whole collapse, so the last stretch is a bare clipped line and the
// code jumps by that gap the moment the squeezed panel takes over.
export const STRIP_H = 32;
// Collapsing by drag: a short deliberate pull or a quick flick lets go, anything smaller springs
// back. The dead zone is what still counts as a plain press on the handle.
export const DRAG_DEAD_ZONE = 6;      // px of movement that still counts as a press
export const COLLAPSE_DISTANCE = 0.2; // share of the panel's height that collapses on release
export const COLLAPSE_FLICK = 0.5;    // px per ms upward that collapses on release

// One line of the preview, as the row components below receive it.

export const charWidthCache = new Map<string, number>();
export const measureCharWidth = (font: string): number => {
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
export const edgeText = (el: Element | null, which: 'first' | 'last'): Text | null => {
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
export const fontOf = (style: CSSStyleDeclaration) =>
  style.font || `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`.trim();
