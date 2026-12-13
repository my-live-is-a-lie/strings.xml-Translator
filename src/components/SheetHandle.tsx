import { useCallback, useEffect, useRef, useState } from 'react';
import { closeThreshold, rubberBand, shouldClose } from '../utils/ui/sheetGesture';

const EXIT_MS = 70;
const SPRING_MS = 280;
const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const PILL_TRANSITION = `width 160ms ease-out, transform ${SPRING_MS}ms ${SPRING}`;

interface SheetHandleProps {
  /** Closes the dialog the handle was rendered into. */
  onClose: () => void;
}

/**
 * The pill at the bottom of a dialog, behaving like the Android navigation-bar gesture.
 *  - Pressing it widens the pill from both ends; letting go shrinks it back.
 *  - Dragging UP: the dialog follows the finger and shrinks into a small card (no fading). Letting go far
 *    enough, or with a quick flick, closes it with a very short shrink-and-fly-up, otherwise it springs back.
 *  - Dragging DOWN: rubber-band resistance. The dialog moves down a little while it grows, and the pill sinks;
 *    letting go springs both back.
 *
 * The dialog is the closest `[role="dialog"]` ancestor and its parent is treated as the dimmed backdrop.
 *
 * Deliberately decorative, not a control: it is hidden from assistive tech and kept out of the tab order,
 * because a drag has no keyboard equivalent and a focusable stop that does nothing would be worse than no
 * stop at all. Every dialog it appears in already has an accessible exit (its own close button, and Escape
 * through useDialog), so nothing is lost.
 *
 * Every style it writes is restored on unmount, so a dialog that goes away mid-drag cannot leave the next
 * one shrunk or its backdrop transparent.
 */
export function SheetHandle({ onClose }: SheetHandleProps) {
  const handle = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ id: number; startY: number; lastY: number; lastT: number; velocity: number; dy: number; threshold: number } | null>(null);
  const touched = useRef<{ card: HTMLElement; backdrop: HTMLElement | null } | null>(null);
  const detach = useRef<(() => void) | null>(null);
  const timer = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const restore = useCallback(() => {
    const t = touched.current;
    if (t) {
      t.card.style.transition = '';
      t.card.style.transform = '';
      t.card.style.transformOrigin = '';
      if (t.backdrop) {
        t.backdrop.style.transition = '';
        t.backdrop.style.backgroundColor = '';
        t.backdrop.style.backdropFilter = '';
      }
      touched.current = null;
    }
    if (pill.current) {
      pill.current.style.transition = PILL_TRANSITION;
      pill.current.style.transform = '';
    }
  }, []);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      detach.current?.();
      restore();
    },
    [restore],
  );

  const parts = (el: HTMLElement) => {
    const card = el.closest<HTMLElement>('[role="dialog"]');
    return card ? { card, backdrop: card.parentElement } : null;
  };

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
    p.card.style.transition = `transform ${EXIT_MS}ms cubic-bezier(0.4, 0, 1, 1)`;
    p.card.style.transform = `translateY(${-window.innerHeight * 0.5}px) scale(0.3)`;
    dim(p.backdrop, 0, `background-color ${EXIT_MS}ms ease-out`);
  };

  // Not memoised on purpose: it reads the live refs and the paint helpers defined in this render, and the
  // window listeners reach it through finishRef below.
  const finish = (cancelled: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    detach.current?.();
    detach.current = null;
    setPressed(false);
    const el = handle.current;
    if (!el) return;
    if (!shouldClose({ dy: d.dy, velocity: d.velocity, threshold: d.threshold, cancelled })) {
      springBack(el);
      return;
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      restore();
      onCloseRef.current();
      return;
    }
    setPill(0, false);
    exit(el);
    timer.current = window.setTimeout(() => onCloseRef.current(), EXIT_MS);
  };

  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Touch pointers get implicit capture, so they keep reporting moves while the finger slides off the
    // strip; an explicit capture is only needed for a mouse (and on Android WebView it can swallow the next
    // touch). Either way the end of the gesture is also watched on the window below, so a dropped capture
    // can never leave the dialog half-shrunk.
    if (e.pointerType === 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId);
    const id = e.pointerId;
    const threshold = closeThreshold(parts(e.currentTarget)?.card.getBoundingClientRect().height ?? 0);
    drag.current = { id, startY: e.clientY, lastY: e.clientY, lastT: e.timeStamp, velocity: 0, dy: 0, threshold };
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

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.velocity = (d.lastY - e.clientY) / dt; // px/ms, positive = upwards
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    const moved = d.startY - e.clientY; // positive = upwards
    d.dy = Math.max(0, moved);
    if (moved > 0) paintUp(e.currentTarget, moved);
    else paintDown(e.currentTarget, -moved);
  };

  return (
    <div
      ref={handle}
      aria-hidden="true"
      role="presentation"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => finish(false)}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => finish(true)}
      style={{ touchAction: 'none' }}
      className="sheet-handle-strip flex items-center justify-center h-9 cursor-grab active:cursor-grabbing select-none shrink-0"
    >
      {/* Centered in a flex row, so changing the width grows and shrinks it from both ends */}
      <span
        ref={pill}
        className={`sheet-handle-pill block h-1.5 rounded-full transition-[width] duration-150 ease-out ${pressed ? 'w-[3.625rem]' : 'w-12'}`}
      />
    </div>
  );
}
