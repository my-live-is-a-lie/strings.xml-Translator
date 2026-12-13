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

/**
 * The page behind a dialog must not scroll, and it must not move either.
 *
 * `overflow: hidden` on the root takes the page's scrollbar away; on a platform that draws a classic scrollbar
 * that widens the viewport, which both shifts the page content and lets a `position: fixed` dialog centre
 * itself on a wider box than the screen - the dialog then sits a few pixels left of centre. Giving the root
 * back the scrollbar's width as padding keeps the content exactly where it was, while the fixed overlay, which
 * ignores the root's padding, now centres on the whole screen.
 */
type Locked = { root: [string, string, string]; body: [string, string] };
let unlocked: Locked | null = null;

const lockPageScroll = () => {
  if (unlocked) return;
  const root = document.documentElement;
  const body = document.body;
  const gap = window.innerWidth - root.clientWidth;
  unlocked = { root: [root.style.overflow, root.style.paddingRight, root.style.overscrollBehavior], body: [body.style.overflow, body.style.paddingRight] };
  // Both elements: the app is exactly one viewport tall (h-screen), so on a phone it is the document scroller
  // that draws the bar at the edge of the screen, and Chrome hands the scrolling to the body as soon as the root
  // stops scrolling. Padding goes on the root only - it is the box the body is laid out in, so the content stays
  // exactly where it was while the bar is gone, and comes back when the lock is released.
  root.style.overflow = 'hidden';
  body.style.overflow = 'hidden';
  root.style.overscrollBehavior = 'none';
  if (gap > 0) root.style.paddingRight = `${gap}px`;
};

const unlockPageScroll = () => {
  if (!unlocked) return;
  const root = document.documentElement;
  const body = document.body;
  [root.style.overflow, root.style.paddingRight, root.style.overscrollBehavior] = unlocked.root;
  [body.style.overflow, body.style.paddingRight] = unlocked.body;
  unlocked = null;
};

const registerDialog = (el: HTMLElement, close: () => void) => {
  openDialogs.set(el, close);
  if (openDialogs.size === 1) lockPageScroll();
  publish();
};

const unregisterDialog = (el: HTMLElement) => {
  if (!openDialogs.delete(el)) return;
  if (openDialogs.size === 0) unlockPageScroll();
  publish();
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
