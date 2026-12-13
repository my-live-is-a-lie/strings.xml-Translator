import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { SheetHandle } from './SheetHandle';
import { closeDialog, isClosableDialog } from '../utils/editor/useDialog';

const DIALOG = '[role="dialog"]';

/**
 * One sheet handle for the whole app: it watches for dialogs opening and closing and portals a single handle
 * into the top-most one, instead of every dialog carrying its own copy of the gesture and drifting apart.
 *
 * Only dialogs that registered a close callback through useDialog get a handle, so the handle can never
 * appear on something it cannot close. The observer only re-scans when a dialog element itself was added or
 * removed, so typing in the editor does not cost a query per mutation.
 */
export function DialogSheetHandles() {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const sync = () => {
      const open = Array.from(document.querySelectorAll<HTMLElement>(DIALOG)).filter(isClosableDialog);
      setTarget(open.length ? open[open.length - 1] : null);
    };
    sync();
    const observer = new MutationObserver((records) => {
      const relevant = records.some(
        (r) =>
          r.type === 'childList' &&
          [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)].some(
            (n) => n instanceof Element && (n.matches(DIALOG) || !!n.querySelector(DIALOG)),
          ),
      );
      if (relevant) sync();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  if (!target) return null;
  return createPortal(<SheetHandle onClose={() => closeDialog(target)} />, target);
}
