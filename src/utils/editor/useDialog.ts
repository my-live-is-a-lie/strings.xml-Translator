import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** An open dialog that knows how to close itself. */
export interface OpenDialog {
  /** The element carrying `role="dialog"`, which is also where the ref from `useDialog` is attached. */
  el: HTMLElement;
  /** Closes this dialog through its own path, never through a synthesised Escape key. */
  close: () => void;
}

/**
 * Every open dialog, in the order it opened. A single shared piece of chrome (the sheet handle) reads this to
 * find the dialog it belongs in, so it never has to watch the document for dialog elements appearing and
 * disappearing, and it cannot miss one that mounted before it started listening.
 */
const openDialogs = new Map<HTMLElement, () => void>();
let snapshot: OpenDialog[] = [];
const listeners = new Set<() => void>();

const publish = () => {
  snapshot = Array.from(openDialogs, ([el, close]) => ({ el, close }));
  for (const listener of listeners) listener();
};

/** Subscribe to dialogs opening and closing. Returns the unsubscribe. */
export const subscribeDialogs = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The open dialogs, oldest first. The same array until one opens or closes, as useSyncExternalStore requires. */
export const getOpenDialogs = (): OpenDialog[] => snapshot;

const registerDialog = (el: HTMLElement, close: () => void) => {
  openDialogs.set(el, close);
  publish();
};

const unregisterDialog = (el: HTMLElement) => {
  if (openDialogs.delete(el)) publish();
};

/**
 * Keyboard accessibility for modal dialogs: moves focus into the dialog when it opens, keeps Tab inside it,
 * closes on Escape, and gives focus back to the element that opened it.
 * Attach the returned ref to the dialog container (the element with role="dialog").
 */
export function useDialog<T extends HTMLElement = HTMLDivElement>(isOpen: boolean, onClose: () => void) {
  const containerRef = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;

    // Focus the first control, or the container itself so Escape/Tab still work
    const focusables = () =>
      container ? Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement) : [];
    const initial = focusables()[0];
    if (initial) initial.focus();
    else container?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !container) return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !container.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !container.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };

    if (container) registerDialog(container, () => onCloseRef.current());

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (container) unregisterDialog(container);
      previouslyFocused?.focus?.();
    };
  }, [isOpen]);

  return containerRef;
}
