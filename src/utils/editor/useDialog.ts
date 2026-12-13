import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Each open dialog registers its own close callback here, so a single shared piece of chrome (the sheet
 * handle) can close whichever dialog it was rendered into through that dialog's own path instead of
 * synthesising an Escape key and hoping the right handler is the one that hears it.
 */
const closeHandlers = new WeakMap<HTMLElement, () => void>();

/** True when this element is an open dialog that knows how to close itself. */
export const isClosableDialog = (el: Element | null | undefined): el is HTMLElement =>
  !!el && el instanceof HTMLElement && closeHandlers.has(el);

/** Closes the dialog that owns `el`. Returns false when nothing was registered for it. */
export const closeDialog = (el: HTMLElement | null | undefined): boolean => {
  const close = el ? closeHandlers.get(el) : undefined;
  if (!close) return false;
  close();
  return true;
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

    if (container) closeHandlers.set(container, () => onCloseRef.current());

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (container) closeHandlers.delete(container);
      previouslyFocused?.focus?.();
    };
  }, [isOpen]);

  return containerRef;
}
