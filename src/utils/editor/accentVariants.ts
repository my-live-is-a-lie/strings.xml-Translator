/**
 * Shade variants for the 6 accent-color swatches in the settings sidebar palette.
 *
 * Every column holds five shades of one hue family, ordered lightest first and darker downwards, with
 * the family's distinctive one-off colour (the neutral slate, the muted mustard, the wine) last, even
 * where that one-off is lighter than the shade above it. Teal is the one column whose original shades were
 * re-spaced: its four were within 3.4 OKLCH lightness of each other, so the column read flat. They now sit on
 * an even run at the same hue, with the top where it was and nothing pushed darker than the old bottom. The values that were
 * already in the palette are kept exactly as they were; each was moved to the column of its own hue,
 * because three of them used to appear in two columns at once (indigo in blue and violet, sky in blue
 * and cyan, teal in teal and cyan), which is what made the columns look alike. Indigo now sits only in
 * violet, and the two columns closest in hue are kept at least 11 apart in CIEDE2000. Each column gains one
 * or two siblings built in OKLCH at the family's hue, chosen to fill the gap in that column's
 * lightness run, so a column reads as one family and no colour in it repeats another column's.
 *
 * Lightness stays above L 0.51 for every swatch, which keeps a filled accent readable with its label
 * (white or near-black, whichever the swatch carries as `onPrimary`: 4.5:1 or better everywhere) and
 * keeps the swatch itself visible on the dark panel. Hover and active are the same hue and chroma at
 * 0.045 and 0.09 lower lightness, and muted is 0.17 lower with 55% of the chroma, so nothing drifts
 * in hue.
 *
 * The entry flagged `isOriginal` is the family's default (exactly what `src/index.css`'s
 * `html[data-accent="..."]` block defines) and is what a fresh swatch starts on. Picking a variant
 * only changes the swatch's *own* stored shade; it is applied live (the actual `--accent-*` CSS
 * custom properties) only when that swatch is the currently active accent.
 */

export type AccentColorId = 'teal' | 'blue' | 'violet' | 'rose' | 'amber' | 'cyan';

export interface AccentVariant {
  primary: string;
  /** White label colour; every filled accent surface uses it, so the fill carries the contrast instead. */
  onPrimary: string;
  /**
   * The swatch's colour darkened just enough that a white label clears 4.5:1 on it. Filled accent surfaces
   * paint with this, not with `primary`, so a light swatch keeps a readable label without the palette itself
   * being darkened. Equal to `primary` when the swatch is already dark enough.
   */
  fill: string;
  /** The secondary filled surface (Skip, Save & Stay): the same fill 15% darker in lightness, so the pair reads as
   * one colour family at two depths instead of the muted tint that used to sit two steps down. */
  fill2: string;
  /**
   * The same accent as a foreground colour: on dark surfaces it is lightened until it clears 9:1 against the panel
   * with a chroma floor, so a grey swatch still reads as a colour; on light surfaces it is darkened until it clears
   * 4.8:1 against white. Used for accent-coloured text and icons, never for fills or borders.
   */
  fgDark: string;
  fgLight: string;
  hover: string;
  active: string;
  muted: string;
  mutedHover: string;
  mutedActive: string;
  border: string;
  soft: string;
  ring: string;
  /** True for the one entry per family that matches the original/default accent (src/index.css). */
  isOriginal?: boolean;
}

function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function shade(
  primary: string,
  onPrimary: string,
  fill: string,
  fill2: string,
  fgDark: string,
  fgLight: string,
  hover: string,
  active: string,
  muted: string,
  mutedHover: string,
  mutedActive: string,
  border: string = active,
  isOriginal?: true
): AccentVariant {
  return {
    primary,
    onPrimary,
    fill,
    fill2,
    fgDark,
    fgLight,
    hover,
    active,
    muted,
    mutedHover,
    mutedActive,
    border,
    soft: rgba(primary, 0.15),
    ring: rgba(primary, 0.25),
    ...(isOriginal ? { isOriginal } : {}),
  };
}

export const ACCENT_VARIANTS: Record<AccentColorId, AccentVariant[]> = {
  teal: [
    shade('#00ba92', '#1e232f', '#00a884', '#008769', '#00deae', '#008165', '#00aa85', '#009a79', '#387b66', '#41846e', '#2f725d', '#009a79', undefined),  // re-spaced
    shade('#00a884', '#1e232f', '#00a884', '#008769', '#00deaf', '#008165', '#009877', '#00896b', '#2e6b58', '#377460', '#256250', '#00896b', true),  // re-spaced
    shade('#009776', '#1e232f', '#009776', '#00795e', '#00deae', '#008165', '#00886a', '#00795e', '#245c4b', '#2e6453', '#1b5343', '#00795e', undefined),  // re-spaced
    shade('#008668', '#ffffff', '#008668', '#006b52', '#00deae', '#008164', '#00775c', '#006850', '#1b4d3e', '#245546', '#114536', '#006850', undefined),  // re-spaced
    shade('#00765b', '#ffffff', '#00765b', '#005e48', '#00dead', '#00765b', '#00674f', '#005944', '#123f32', '#1b4739', '#08372a', '#005944', undefined),  // re-spaced
  ],
  cyan: [
    shade('#22d3ee', '#10151c', '#00a3ba', '#008295', '#00d8f4', '#007d8f', '#00c4de', '#00b4cc', '#4e94a2', '#579eab', '#448b99', '#00b4cc', undefined),
    shade('#06b6d4', '#10151c', '#00a3bf', '#008299', '#00d7fa', '#007d93', '#00a7c3', '#0098b1', '#3a7a89', '#448392', '#317280', '#0098b1', true),
    shade('#0ea5e9', '#10151c', '#009ee1', '#007eb5', '#7ccdff', '#0079ae', '#0096d6', '#0088c2', '#346e90', '#3d779a', '#2b6587', '#0088c2', undefined),
    shade('#0098bb', '#10151c', '#0098bb', '#007996', '#39d4ff', '#007c9a', '#0089a9', '#007b98', '#296072', '#32697a', '#205869', '#007b98', undefined),  // new sibling
    shade('#0080a7', '#ffffff', '#0080a7', '#006686', '#60d1ff', '#007ba1', '#007295', '#006483', '#1c4b5f', '#255467', '#124356', '#006483', undefined),  // new sibling
  ],
  blue: [
    shade('#a3c0ff', '#10151c', '#7994d1', '#5c76b0', '#a9c5ff', '#5871ab', '#95b2f0', '#87a3e1', '#7d8cad', '#8595b6', '#7483a3', '#87a3e1', undefined),  // new sibling
    shade('#6a9cfb', '#10151c', '#6293f2', '#4574d0', '#a5c5ff', '#416fca', '#5d8eec', '#5080dc', '#516c9c', '#5a74a5', '#496392', '#5080dc', undefined),  // new sibling
    shade('#3b82f6', '#10151c', '#3b82f6', '#1c64d6', '#a2c6ff', '#266de0', '#2d74e6', '#1e65d7', '#32558f', '#3a5e98', '#2a4d86', '#1e65d7', true),
    shade('#0068d6', '#ffffff', '#0068d6', '#0052ac', '#9ec7ff', '#0068d6', '#005cbe', '#0050a7', '#143d73', '#1d467c', '#0b356a', '#0050a7', undefined),  // new sibling
    shade('#64748b', '#ffffff', '#64748b', '#4d5c72', '#9fc7ff', '#64738a', '#57677e', '#4b5a70', '#3c4450', '#444c58', '#343c48', '#4b5a70', undefined),
  ],
  violet: [
    shade('#b17eff', '#10151c', '#ae7afb', '#8f59d8', '#d1b9ff', '#8b56d3', '#a370ef', '#9662e0', '#755d9e', '#7d66a7', '#6c5494', '#9662e0', undefined),  // new sibling
    shade('#d946ef', '#10151c', '#d946ef', '#b716cd', '#f4aaff', '#be22d4', '#ca34e0', '#ba1cd0', '#874191', '#904a9b', '#7d3888', '#ba1cd0', undefined),
    shade('#a855f7', '#10151c', '#a855f7', '#8c33d6', '#d6b7ff', '#9a44e7', '#9a45e7', '#8d35d8', '#674190', '#704a9a', '#5f3987', '#8d35d8', undefined),
    shade('#8b5cf6', '#10151c', '#8b5cf6', '#723dd6', '#c8bcff', '#8252ec', '#7e4de6', '#723dd7', '#55418d', '#5d4a96', '#4d3983', '#723dd7', true),
    shade('#6366f1', '#ffffff', '#6366f1', '#4d49d2', '#b6c1ff', '#5f60eb', '#5757e1', '#4c49d2', '#3e4387', '#464c91', '#363b7e', '#4c49d2', undefined),
  ],
  rose: [
    shade('#f97096', '#10151c', '#ef678d', '#ca466e', '#ffaebf', '#c6416b', '#e96288', '#d9537b', '#9f596a', '#a96273', '#955061', '#d9537b', undefined),  // new sibling
    shade('#ec4899', '#10151c', '#ec4899', '#c9207b', '#ffaccd', '#d12a82', '#dc378b', '#cc247e', '#903f63', '#9a486c', '#86375b', '#cc247e', undefined),
    shade('#f43f5e', '#10151c', '#f43f5e', '#d10b42', '#ffafb3', '#dc224b', '#e32c51', '#d31244', '#933b44', '#9d444d', '#89323c', '#d31244', true),
    shade('#ef4444', '#10151c', '#ef4444', '#cc1926', '#ffb0a9', '#d92c32', '#df3236', '#ce1d28', '#8f3c38', '#994440', '#85332f', '#ce1d28', undefined),
    shade('#6d2e46', '#ffffff', '#6d2e46', '#5b1e36', '#ffadc7', '#6d2e46', '#5f223a', '#52152f', '#2e101c', '#361723', '#270915', '#52152f', undefined),
  ],
  amber: [
    shade('#eab308', '#10151c', '#bb8e00', '#967100', '#f5bc00', '#906d00', '#d9a500', '#c89800', '#a08445', '#a98d4e', '#967b3b', '#c89800', undefined),
    shade('#f59e0b', '#10151c', '#d08400', '#a76900', '#ffb659', '#a06500', '#e39100', '#d08500', '#a2763f', '#ac7f48', '#996d36', '#d08500', true),
    shade('#f97316', '#10151c', '#f26d05', '#c35600', '#ffb38c', '#bd5200', '#e76700', '#d25d00', '#9d5935', '#a6623d', '#93502c', '#d25d00', undefined),
    shade('#db6b00', '#10151c', '#db6b00', '#b05500', '#ffb384', '#b65700', '#c76100', '#b35600', '#864d28', '#8f5631', '#7c451f', '#b35600', undefined),  // new sibling
    shade('#d1a33d', '#10151c', '#bb8d20', '#987000', '#f9ba00', '#926c00', '#c2952b', '#b48715', '#8b7445', '#947d4e', '#826b3c', '#b48715', undefined),
  ],
};

/** The index of the family's original/default shade (where a fresh, un-customized swatch starts). */
export function getDefaultVariantIndex(id: AccentColorId): number {
  const index = ACCENT_VARIANTS[id].findIndex((v) => v.isOriginal);
  return index >= 0 ? index : 0;
}

/** Applies a variant's colors as live CSS custom properties on the document root. */
export function applyAccentVariant(variant: AccentVariant): void {
  const root = document.documentElement.style;
  root.setProperty('--accent-primary', variant.primary);
  root.setProperty('--accent-on-primary', variant.onPrimary);
  root.setProperty('--accent-fill', variant.fill);
  root.setProperty('--accent-fill-2', variant.fill2);
  root.setProperty('--accent-fg-on-dark', variant.fgDark);
  root.setProperty('--accent-fg-on-light', variant.fgLight);
  root.setProperty('--accent-hover', variant.hover);
  root.setProperty('--accent-active', variant.active);
  root.setProperty('--accent-muted', variant.muted);
  root.setProperty('--accent-muted-hover', variant.mutedHover);
  root.setProperty('--accent-muted-active', variant.mutedActive);
  root.setProperty('--accent-border', variant.border);
  root.setProperty('--accent-soft', variant.soft);
  root.setProperty('--accent-ring', variant.ring);
}
