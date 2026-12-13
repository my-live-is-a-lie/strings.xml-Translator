import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/i18n';
import { TAP_SLOP, closeThreshold, isTap, rubberBand, shouldClose } from '../utils/ui/sheetGesture';
import { sheetTarget } from '../utils/ui/sheetTarget';

const EXIT_MS = 70;
const SPRING_MS = 280;
/** After handing the close to the dialog, how long to wait before concluding that it declined. */
const REFUSAL_CHECK_MS = 250;
const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const PILL_TRANSITION = `width 160ms ease-out, transform ${SPRING_MS}ms ${SPRING}`;

interface SheetHandleProps {
  /** Closes the dialog the handle was rendered into. */
  onClose: () => void;
}

/**
 * The pill at the bottom of a dialog, behaving like the Android navigation-bar gesture.
 *  - A single press closes the dialog with the same short shrink-and-fly-up the drag uses.
 *  - Dragging UP: the dialog follows the finger and shrinks into a small card (no fading). Letting go far
 *    enough, or with a quick flick, closes it the same way, otherwise it springs back. What counts is where the
 *    finger is when it lets go, so dragging up and coming back to the start does not close.
 *  - Dragging DOWN: rubber-band resistance. The dialog moves down a little while it grows, and the pill sinks;
 *    letting go springs both back.
 *
 * The dialog is the closest `[role="dialog"]` ancestor and its parent is treated as the dimmed backdrop.
 *
 * It is a real button now, not decoration: focusable, labelled, and it answers Enter and Space, because a press
 * closes the dialog. A cancelled pointer or a lost capture still never closes anything.
 *
 * It stays at the bottom edge of the visible card (sticky), so a tall dialog that scrolls still shows it, and it
 * moves itself back to the end of the card when the dialog adds content after it.
 *
 * The strip deliberately does NOT use `touch-action: none`. On Chrome a large drag on a touch-action:none region
 * makes the browser swallow the click of the next tap for about a second - a plain inert div with that style and
 * no listeners reproduces it - which showed up as "the first tap after closing with the handle does nothing".
 * Instead a non-passive touchmove listener stops the dialog from scrolling itself while a drag is running, which
 * leaves the browser's tap handling alone.
 *
 * The close is handed to the dialog's own onClose, which may decline (busy, asks to confirm first). When the
 * dialog is still there shortly after, the card springs back and the handle answers again, instead of being left
 * shrunk and dead.
 *
 * Every style it writes is restored on unmount, so a dialog that goes away mid-drag cannot leave the next one
 * shrunk or its backdrop transparent.
 */
export function SheetHandle({ onClose }: SheetHandleProps) {
  const { t } = useT();
  const button = useRef<HTMLButtonElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const drag = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastY: number;
    lastT: number;
    velocity: number;
    /** Where the finger is now, in px above where it started (negative = below). Not the furthest it has been. */
    dy: number;
    /** The furthest the finger has been from where it started, any direction: decides tap versus drag. */
    maxDist: number;
    threshold: number;
    startedAt: number;
  } | null>(null);
  const touched = useRef<{ card: HTMLElement; backdrop: HTMLElement | null } | null>(null);
  const detach = useRef<(() => void) | null>(null);
  const timer = useRef<number | null>(null);
  const refusal = useRef<number | null>(null);
  const mounted = useRef(false);
  const closing = useRef(false);
  const dragged = useRef(false);
  const onCloseRef = useRef(onClose);
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const restore = () => {
    const t2 = touched.current;
    if (t2) {
      t2.card.style.transition = '';
      t2.card.style.transform = '';
      t2.card.style.transformOrigin = '';
      if (t2.backdrop) {
        t2.backdrop.style.transition = '';
        t2.backdrop.style.backgroundColor = '';
        t2.backdrop.style.backdropFilter = '';
      }
      touched.current = null;
    }
    if (pill.current) {
      pill.current.style.transition = PILL_TRANSITION;
      pill.current.style.transform = '';
    }
  };

  useEffect(() => {
    const el = button.current;
    if (!el) return;
    // The drag has to stop the dialog from scrolling under it. Done with a non-passive listener rather than
    // touch-action: none, which is what used to swallow the next tap (see the note above).
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current) e.preventDefault();
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, []);

  // The handle has to sit on the card's own bottom edge, not inside its padding: these dialogs carry their own
  // p-4/p-5, and a strip placed inside that padding reads as a grey bar pasted in the middle of the card with a
  // white gap under it. So the touch area is widened past the horizontal padding and the card's bottom padding is
  // dropped while the handle is mounted, which puts it flush with the edge and lets the card's rounded corner
  // clip it. Nothing per dialog: it measures whatever padding it finds.
  //
  // Two things make that measurement more than a one-off. The width has to be said out loud: `w-full` plus a
  // negative margin shifts the strip instead of widening it, which left it a padding short of the card's right
  // edge and put the pill half a padding off the card's centre. And the padding itself moves: a responsive
  // `px-3.5 sm:p-6` changes with the viewport, so rotating a phone with a dialog open crosses that breakpoint.
  useEffect(() => {
    const el = button.current;
    const card = el ? sheetTarget(el)?.card : null;
    if (!el || !card) return;
    const fitToPadding = () => {
      const cs = window.getComputedStyle(card);
      const left = parseFloat(cs.paddingLeft) || 0;
      const right = parseFloat(cs.paddingRight) || 0;
      // Inline margins follow the writing direction; padding does not. In RTL the inline start is the right edge,
      // so a card with lopsided padding would get the two values the wrong way round and the strip would sit off
      // its edge. The width is the sum either way.
      const [start, end] = cs.direction === 'rtl' ? [right, left] : [left, right];
      el.style.marginInlineStart = start ? `-${start}px` : '';
      el.style.marginInlineEnd = end ? `-${end}px` : '';
      el.style.width = left || right ? `calc(100% + ${left + right}px)` : '';
    };
    fitToPadding();
    // Captured once, from the card's own inline style: re-reading the computed value later would only find the
    // zero written below.
    const previousBottom = card.style.paddingBottom;
    if ((parseFloat(window.getComputedStyle(card).paddingBottom) || 0) > 0) card.style.paddingBottom = '0px';
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fitToPadding);
    observer?.observe(card);
    return () => {
      observer?.disconnect();
      card.style.paddingBottom = previousBottom;
    };
  }, []);

  // Content the dialog adds later (an error line, a footer that appears after a click) is appended by React after
  // this button, which would leave the handle in the middle of the card. Keep it the last child. The parent check
  // matters: once React has removed the handle there is nothing to put back.
  useEffect(() => {
    const el = button.current;
    const card = el?.parentElement;
    if (!el || !card) return;
    const keepLast = () => {
      if (el.parentNode === card && card.lastElementChild !== el) card.appendChild(el);
    };
    const observer = new MutationObserver(keepLast);
    observer.observe(card, { childList: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) window.clearTimeout(timer.current);
      if (refusal.current !== null) window.clearTimeout(refusal.current);
      detach.current?.();
      restore();
    };
  }, []);

  const parts = (el: HTMLElement) => sheetTarget(el);

  // Only the dimmed background fades (never the dialog itself, which is a child of it, so no `opacity` here)
  const dim = (backdrop: HTMLElement | null, factor: number, transition: string) => {
    if (!backdrop) return;
    backdrop.style.transition = transition;
    backdrop.style.backgroundColor = factor < 1 ? `rgba(0, 0, 0, ${0.6 * factor})` : '';
    backdrop.style.backdropFilter = factor < 1 ? 'none' : '';
  };

  const setPill = (y: number, animate: boolean) => {
    const el = pill.current;
    if (!el) return;
    el.style.transition = animate ? PILL_TRANSITION : 'width 160ms ease-out';
    el.style.transform = y ? `translateY(${y}px)` : '';
  };

  /** Follows the finger upwards: translate + shrink. */
  const paintUp = (el: HTMLElement, dy: number) => {
    const p = parts(el);
    if (!p) return;
    touched.current = p;
    const progress = Math.min(1, dy / Math.max(1, window.innerHeight * 0.5));
    p.card.style.transition = 'none';
    p.card.style.transformOrigin = '50% 100%';
    p.card.style.transform = `translateY(${-dy}px) scale(${1 - progress * 0.55})`;
    dim(p.backdrop, Math.max(0, 1 - Math.min(1, dy / 320)), 'none');
    setPill(0, false);
  };

  /** Pulling downwards: rubber-band stretch. The dialog sinks and grows downwards (origin = top edge). */
  const paintDown = (el: HTMLElement, down: number) => {
    const p = parts(el);
    if (!p) return;
    touched.current = p;
    const r = rubberBand(down);
    p.card.style.transition = 'none';
    p.card.style.transformOrigin = '50% 0%';
    p.card.style.transform = `translateY(${r * 0.3}px) scale(${1 + r * 0.0007})`;
    dim(p.backdrop, 1, 'none');
    setPill(Math.min(10, r * 0.25), false);
  };

  /** Back to the normal size and place, with a small elastic overshoot. */
  const springBack = (el: HTMLElement) => {
    const p = parts(el);
    if (p) {
      p.card.style.transition = `transform ${SPRING_MS}ms ${SPRING}`;
      p.card.style.transform = '';
      p.card.style.transformOrigin = '';
      dim(p.backdrop, 1, `background-color ${SPRING_MS}ms ease-out`);
    }
    setPill(0, true);
  };

  /** Very short exit: the card keeps shrinking and flies up, like closing an app from the nav bar. */
  const exit = (el: HTMLElement) => {
    const p = parts(el);
    if (!p) return;
    // Remembered so restore() can undo it, which a press (no drag before it) would otherwise leave behind.
    touched.current = p;
    p.card.style.transition = `transform ${EXIT_MS}ms cubic-bezier(0.4, 0, 1, 1)`;
    p.card.style.transform = `translateY(${-window.innerHeight * 0.5}px) scale(0.3)`;
    dim(p.backdrop, 0, `background-color ${EXIT_MS}ms ease-out`);
  };

  /**
   * Asks the dialog to close, then checks that it did. A dialog whose own onClose declines (it is busy, or asks
   * to confirm first) stays mounted; the card then springs back and the handle answers again, instead of
   * staying shrunk with a handle that no longer responds.
   */
  const handOver = () => {
    timer.current = null;
    onCloseRef.current();
    refusal.current = window.setTimeout(() => {
      refusal.current = null;
      const el = button.current;
      if (!mounted.current || !el || !el.isConnected) return;
      closing.current = false;
      springBack(el);
    }, REFUSAL_CHECK_MS);
  };

  /** The one way out of here: the same animation for a press, a drag and the keyboard. Runs once. */
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    const el = button.current;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    if (!el || reduce) {
      restore();
      handOver();
      return;
    }
    setPill(0, false);
    exit(el);
    timer.current = window.setTimeout(handOver, EXIT_MS);
  };

  // Not memoised on purpose: it reads the live refs and the paint helpers of this render, and the window
  // listeners reach it through finishRef below.
  const finish = (cancelled: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    detach.current?.();
    detach.current = null;
    setPressed(false);
    dragged.current = d.maxDist >= TAP_SLOP;
    const el = button.current;
    if (!el) return;
    if (cancelled) {
      springBack(el);
      return;
    }
    if (isTap({ maxDist: d.maxDist, elapsedMs: Date.now() - d.startedAt })) {
      close();
      return;
    }
    if (!shouldClose({ dy: d.dy, velocity: d.velocity, threshold: d.threshold, cancelled })) {
      springBack(el);
      return;
    }
    close();
  };

  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Touch pointers get implicit capture, so they keep reporting moves while the finger slides off the strip;
    // an explicit capture is only needed for a mouse. Either way the end of the gesture is also watched on the
    // window, so a dropped capture can never leave the dialog half-shrunk.
    if (e.pointerType === 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId);
    const id = e.pointerId;
    const threshold = closeThreshold(parts(e.currentTarget)?.card.getBoundingClientRect().height ?? 0);
    drag.current = {
      id,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      lastT: e.timeStamp,
      velocity: 0,
      dy: 0,
      maxDist: 0,
      threshold,
      startedAt: Date.now(),
    };
    setPressed(true);
    const onWindowEnd = (ev: PointerEvent) => {
      if (ev.pointerId === id) finishRef.current(ev.type === 'pointercancel');
    };
    window.addEventListener('pointerup', onWindowEnd, true);
    window.addEventListener('pointercancel', onWindowEnd, true);
    detach.current = () => {
      window.removeEventListener('pointerup', onWindowEnd, true);
      window.removeEventListener('pointercancel', onWindowEnd, true);
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.velocity = (d.lastY - e.clientY) / dt; // px/ms, positive = upwards
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    const moved = d.startY - e.clientY; // positive = upwards
    d.dy = moved; // where the finger is now: letting go back at the start must not close
    d.maxDist = Math.max(d.maxDist, Math.abs(moved), Math.abs(e.clientX - d.startX));
    if (moved > 0) paintUp(e.currentTarget, moved);
    else paintDown(e.currentTarget, -moved);
  };

  return (
    <button
      ref={button}
      type="button"
      aria-label={t('close_dialog')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => finish(false)}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => finish(true)}
      onClick={() => {
        // A drag that ended on the strip still produces a click; only a press that never moved is a press.
        if (dragged.current) {
          dragged.current = false;
          return;
        }
        close();
      }}
      onKeyDown={(e) => {
        // Space and Enter already produce a click on a button; stop the page from scrolling on Space.
        if (e.key === ' ' || e.key === 'Enter') e.preventDefault();
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') close();
      }}
      className="sheet-handle-strip sticky bottom-0 flex w-full items-center justify-center h-9 bg-inherit cursor-grab active:cursor-grabbing select-none shrink-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent-fg)]"
    >
      {/* Centered in a flex row, so changing the width grows and shrinks it from both ends */}
      <span
        ref={pill}
        className={`sheet-handle-pill block h-1.5 rounded-full transition-[width] duration-150 ease-out ${pressed ? 'w-[3.625rem]' : 'w-12'}`}
      />
    </button>
  );
}
