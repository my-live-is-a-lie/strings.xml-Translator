/**
 * Where the sheet handle belongs inside a dialog.
 *
 * Most dialogs here put `role="dialog"` on the card itself, with the dimmed backdrop as its parent. A few put the
 * role on a full-screen wrapper that carries the dimmed background, with the card as its only child; the handle
 * has to go inside that card, not at the bottom of the screen, and a drag has to move the card, not the overlay.
 *
 * A wrapper is recognised by what only a wrapper looks like: positioned out of the flow (fixed or absolute),
 * covering the viewport in both directions, and holding a single element. Height alone is not enough: an
 * ordinary card that has grown to its max-height covers 90% of the screen too.
 */
export interface SheetTarget {
  card: HTMLElement;
  backdrop: HTMLElement | null;
}

const DIALOG = '[role="dialog"], [role="alertdialog"]';

/** The card inside a full-screen overlay, or null when the dialog is not one. */
function wrapperCard(dialog: HTMLElement): HTMLElement | null {
  const onlyChild = dialog.firstElementChild;
  if (dialog.children.length !== 1 || !(onlyChild instanceof HTMLElement)) return null;
  const position = window.getComputedStyle(dialog).position;
  if (position !== 'fixed' && position !== 'absolute') return null;
  const rect = dialog.getBoundingClientRect();
  const covers = rect.width >= window.innerWidth * 0.98 && rect.height >= window.innerHeight * 0.9;
  return covers ? onlyChild : null;
}

export const sheetTarget = (el: Element | null | undefined): SheetTarget | null => {
  const dialog = el?.closest<HTMLElement>(DIALOG);
  if (!dialog) return null;
  const wrapped = wrapperCard(dialog);
  if (wrapped) return { card: wrapped, backdrop: dialog };
  return { card: dialog, backdrop: dialog.parentElement };
};
