/**
 * Where the sheet handle belongs inside a dialog.
 *
 * Most dialogs here put `role="dialog"` on the card itself, with the dimmed backdrop as its parent. A few put the
 * role on a full-screen wrapper that carries the dimmed background, with the card as its only child; the handle
 * has to go inside that card, not at the bottom of the screen, and a drag has to move the card, not the overlay.
 * One rule covers both: a dialog that fills the viewport and has a single element child is a wrapper.
 */
export interface SheetTarget {
  card: HTMLElement;
  backdrop: HTMLElement | null;
}

export const sheetTarget = (el: Element | null | undefined): SheetTarget | null => {
  const dialog = el?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  if (!dialog) return null;
  const onlyChild = dialog.firstElementChild;
  const fillsViewport = dialog.getBoundingClientRect().height >= window.innerHeight * 0.9;
  if (fillsViewport && onlyChild instanceof HTMLElement && dialog.children.length === 1) {
    return { card: onlyChild, backdrop: dialog };
  }
  return { card: dialog, backdrop: dialog.parentElement };
};
