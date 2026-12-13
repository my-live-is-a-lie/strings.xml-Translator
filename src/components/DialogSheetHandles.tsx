import { useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { SheetHandle } from './SheetHandle';
import { getOpenDialogs, subscribeDialogs } from '../utils/editor/useDialog';
import { sheetTarget } from '../utils/ui/sheetTarget';

/**
 * How high a dialog sits, as the browser will paint it.
 *
 * The card itself is usually not positioned, and the `z-50`/`z-[120]` that actually decides the order sits on
 * the full-screen wrapper above it, so the answer is the highest z-index anywhere on the way up to the body.
 * An unpositioned card in a plain wrapper answers 0, and then the dialog that opened last wins, which is the
 * order a modal stack is expected to have.
 */
const stackingZ = (el: HTMLElement): number => {
  let highest = 0;
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    const value = Number.parseInt(window.getComputedStyle(node).zIndex, 10);
    if (!Number.isNaN(value) && value > highest) highest = value;
  }
  return highest;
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
  // on every render: the app re-renders on every keystroke behind an open dialog.
  const card = useMemo(() => (top ? (sheetTarget(top.el)?.card ?? top.el) : null), [top]);

  if (!top || !card) return null;
  return createPortal(<SheetHandle onClose={top.close} />, card);
}
