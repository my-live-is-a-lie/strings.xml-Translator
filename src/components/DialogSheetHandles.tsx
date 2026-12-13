import { useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { SheetHandle } from './SheetHandle';
import { getOpenDialogs, subscribeDialogs } from '../utils/editor/useDialog';
import { sheetTarget } from '../utils/ui/sheetTarget';

/**
 * How high a dialog sits, as the browser will paint it.
 *
 * Only the body's own children are compared in the root stacking context, so the answer is the outermost
 * z-index on the way up to the body, not the highest one: a `z-[999]` card inside a `z-50` wrapper is still
 * painted below a dialog whose wrapper sits at `z-[120]`. The card itself is usually not positioned, and the
 * `z-50`/`z-[120]` that decides the order sits on the full-screen wrapper above it. A dialog with no numeric
 * z-index anywhere answers 0, and then the one that opened last wins, which is the order a modal stack is
 * expected to have.
 */
const stackingZ = (el: HTMLElement): number => {
  let outermost = 0;
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    const value = Number.parseInt(window.getComputedStyle(node).zIndex, 10);
    if (!Number.isNaN(value)) outermost = value;
  }
  return outermost;
};

/**
 * One sheet handle for the whole app: it reads the registry `useDialog` publishes and portals a single handle
 * into the dialog that is on top, instead of every dialog carrying its own copy of the gesture and drifting
 * apart.
 *
 * Only dialogs that registered through `useDialog` are in that registry, so the handle can never appear on
 * something it cannot close, and a dialog that mounts before this component starts listening is already in it.
 */
export function DialogSheetHandles() {
  const dialogs = useSyncExternalStore(subscribeDialogs, getOpenDialogs, getOpenDialogs);

  const top = useMemo(() => {
    let best: (typeof dialogs)[number] | null = null;
    let bestZ = -Infinity;
    // The registry is in the order the dialogs opened, so a tie on z-index goes to the one that opened last.
    for (const dialog of dialogs) {
      const z = stackingZ(dialog.el);
      if (z >= bestZ) {
        best = dialog;
        bestZ = z;
      }
    }
    return best;
  }, [dialogs]);

  // Where the handle goes is a question about layout, so it is answered when the top dialog changes rather than
  // on every render: the app re-renders on every keystroke behind an open dialog. Keyed on the element, because
  // every publish hands out a new entry object for the same dialog.
  const topEl = top?.el ?? null;
  const card = useMemo(() => (topEl ? (sheetTarget(topEl)?.card ?? topEl) : null), [topEl]);

  if (!top || !card) return null;
  return createPortal(<SheetHandle onClose={top.close} />, card);
}
