// @vitest-environment jsdom
// The sheet handle: a press closes, a real drag does not unless it is meant to, and it never opts out of
// touch-action (which is what made the browser swallow the next tap).
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SheetHandle } from './SheetHandle';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let backdrop: HTMLDivElement;
let dialog: HTMLDivElement;
let root: Root;
let closed: number;

const onClose = () => {
  closed += 1;
};

beforeEach(() => {
  closed = 0;
  vi.useFakeTimers();
  host = document.createElement('div');
  backdrop = document.createElement('div');
  dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  backdrop.appendChild(dialog);
  host.appendChild(backdrop);
  document.body.appendChild(host);
  root = createRoot(dialog);
  act(() => {
    root.render(<SheetHandle onClose={onClose} />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const strip = () => dialog.querySelector('button') as HTMLButtonElement;

const fire = (el: Element | Window, type: string, props: Record<string, unknown> = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const { timeStamp, ...rest } = props;
  Object.assign(event, { pointerId: 1, pointerType: 'touch', button: 0, clientX: 100, clientY: 500, ...rest });
  if (typeof timeStamp === 'number') Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  act(() => {
    el.dispatchEvent(event);
  });
  return event;
};

const press = (fromY: number, toY: number, steps = 1, stepMs = 10) => {
  const el = strip();
  fire(el, 'pointerdown', { clientY: fromY });
  for (let i = 1; i <= steps; i++) {
    fire(el, 'pointermove', { clientY: fromY + ((toY - fromY) * i) / steps, timeStamp: i * stepMs });
  }
  fire(el, 'pointerup', { clientY: toY });
};

const settle = () => act(() => void vi.advanceTimersByTime(200));
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('SheetHandle', () => {
  it('closes on a single press, through the same exit animation as a drag', () => {
    press(500, 500);
    expect(dialog.style.transform).toContain('scale(0.3)');
    expect(closed).toBe(0);
    settle();
    expect(closed).toBe(1);
  });

  it('treats a few pixels of drift as a press, not a drag', () => {
    press(500, 494);
    settle();
    expect(closed).toBe(1);
  });

  it('does not close when a slow drag springs back', () => {
    // 60px over 600ms: a real drag, too slow to be a flick, well under the 110px floor of the threshold.
    press(500, 440, 6, 100);
    settle();
    expect(closed).toBe(0);
    expect(dialog.style.transform).toBe('');
  });

  it('closes when the drag travels past the dialog’s own threshold', () => {
    dialog.getBoundingClientRect = () => ({ height: 800, width: 400, top: 0, left: 0, right: 400, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
    press(500, 200, 10);
    settle();
    expect(closed).toBe(1);
  });

  it('does not close when the finger goes far up and comes back to where it started', () => {
    dialog.getBoundingClientRect = () => ({ height: 800, width: 400, top: 0, left: 0, right: 400, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
    const el = strip();
    fire(el, 'pointerdown', { clientY: 500 });
    fire(el, 'pointermove', { clientY: 200, timeStamp: 100 }); // 300px up, past the 150px threshold
    fire(el, 'pointermove', { clientY: 500, timeStamp: 600 }); // and back to the start
    fire(el, 'pointerup', { clientY: 500 });
    settle();
    expect(closed).toBe(0);
    expect(dialog.style.transform).toBe('');
  });

  it('never closes on a cancelled pointer, however far it went', () => {
    const el = strip();
    fire(el, 'pointerdown', { clientY: 500 });
    fire(el, 'pointermove', { clientY: 200 });
    fire(el, 'pointercancel', { clientY: 200 });
    settle();
    expect(closed).toBe(0);
    expect(dialog.style.transform).toBe('');
  });

  it('closes from the keyboard, and is a labelled button in the tab order', () => {
    const el = strip();
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('aria-label')).toBeTruthy();
    expect(el.getAttribute('aria-hidden')).toBeNull();
    fire(el, 'keydown', { key: 'Enter' });
    fire(el, 'keyup', { key: 'Enter' });
    settle();
    expect(closed).toBe(1);
  });

  it('does not opt out of touch-action, and stops the scroll itself', () => {
    const el = strip();
    expect(el.style.touchAction).not.toBe('none');
    fire(el, 'pointerdown', { clientY: 500 });
    const move = fire(el, 'touchmove', { clientY: 460 });
    expect(move.defaultPrevented).toBe(true);
  });

  it('sits on the card’s own bottom edge, outside its padding', () => {
    act(() => root.unmount());
    dialog.style.padding = '20px';
    root = createRoot(dialog);
    act(() => {
      root.render(<SheetHandle onClose={onClose} />);
    });
    const el = strip();
    expect(dialog.style.paddingBottom).toBe('0px');
    expect(el.style.marginInlineStart).toBe('-20px');
    expect(el.style.marginInlineEnd).toBe('-20px');
    act(() => root.unmount());
    // the card gets its own bottom padding back, whatever it was
    expect(dialog.style.paddingBottom).toBe('20px');
    root = createRoot(dialog);
  });

  it('re-reads the card padding when the card’s box changes, and stops watching when it goes', () => {
    act(() => root.unmount());
    dialog.style.padding = '20px';
    const callbacks: ResizeObserverCallback[] = [];
    const observed: Element[] = [];
    let disconnected = 0;
    (globalThis as Record<string, unknown>).ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback);
      }
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {
        disconnected += 1;
      }
    };
    try {
      root = createRoot(dialog);
      act(() => {
        root.render(<SheetHandle onClose={onClose} />);
      });
      const el = strip();
      expect(observed).toContain(dialog);
      expect(el.style.width).toBe('calc(100% + 40px)');

      // what a breakpoint change does under an open dialog: the padding moves, the box does not
      dialog.style.padding = '0 24px';
      act(() => {
        for (const cb of callbacks) cb([{ target: dialog } as unknown as ResizeObserverEntry], {} as ResizeObserver);
      });
      expect(el.style.marginInlineStart).toBe('-24px');
      expect(el.style.marginInlineEnd).toBe('-24px');
      expect(el.style.width).toBe('calc(100% + 48px)');

      act(() => root.unmount());
      expect(disconnected).toBe(1);
    } finally {
      Reflect.deleteProperty(globalThis, 'ResizeObserver');
      root = createRoot(dialog);
    }
  });

  it('puts each margin on the side it belongs to, in either writing direction', () => {
    act(() => root.unmount());
    // lopsided padding: 24px on the left, 8px on the right
    dialog.style.padding = '0 8px 0 24px';
    root = createRoot(dialog);
    act(() => {
      root.render(<SheetHandle onClose={onClose} />);
    });
    // left to right: the inline start is the left edge, so the 24px side leads
    expect(strip().style.marginInlineStart).toBe('-24px');
    expect(strip().style.marginInlineEnd).toBe('-8px');
    expect(strip().style.width).toBe('calc(100% + 32px)');

    act(() => root.unmount());
    dialog.style.direction = 'rtl';
    root = createRoot(dialog);
    act(() => {
      root.render(<SheetHandle onClose={onClose} />);
    });
    // right to left: the inline start is the right edge, so the 8px side leads
    expect(strip().style.marginInlineStart).toBe('-8px');
    expect(strip().style.marginInlineEnd).toBe('-24px');
    expect(strip().style.width).toBe('calc(100% + 32px)');
  });

  it('restores the dialog and the backdrop when it goes away mid-drag', () => {
    const el = strip();
    fire(el, 'pointerdown', { clientY: 500 });
    fire(el, 'pointermove', { clientY: 400 });
    expect(dialog.style.transform).not.toBe('');
    expect(backdrop.style.backgroundColor).not.toBe('');
    act(() => root.unmount());
    expect(dialog.style.transform).toBe('');
    expect(dialog.style.transition).toBe('');
    expect(backdrop.style.backgroundColor).toBe('');
    expect(backdrop.style.backdropFilter).toBe('');
    root = createRoot(dialog); // keep afterEach happy
  });

  describe('when the dialog declines to close', () => {
    it('springs the card back and answers the next press, instead of staying shrunk and dead', () => {
      press(500, 500);
      advance(70); // the exit has run and the dialog was asked to close
      expect(closed).toBe(1);
      expect(dialog.style.transform).toContain('scale(0.3)');

      advance(300); // it is still here, so it did not close
      expect(dialog.style.transform).toBe('');
      expect(backdrop.style.backgroundColor).toBe('');

      press(500, 500);
      advance(70);
      expect(closed).toBe(2);
    });

    it('does the same when the exit animation is skipped for reduced motion', () => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: () => ({ matches: true }),
      });
      try {
        press(500, 500);
        expect(closed).toBe(1);
        advance(300);
        press(500, 500);
        expect(closed).toBe(2);
      } finally {
        Reflect.deleteProperty(window, 'matchMedia');
      }
    });

    it('leaves everything alone when the dialog did close and the handle went with it', () => {
      press(500, 500);
      advance(70);
      expect(closed).toBe(1);
      act(() => root.unmount()); // the dialog closed, so the handle is gone
      advance(400);
      expect(dialog.style.transform).toBe('');
      expect(closed).toBe(1);
      root = createRoot(dialog); // keep afterEach happy
    });
  });

  describe('inside a dialog that scrolls', () => {
    it('sticks to the bottom edge of the visible card', () => {
      const cls = strip().className.split(/\s+/);
      expect(cls).toContain('sticky');
      expect(cls).toContain('bottom-0');
    });

    it('moves back to the end of the card when content is added after it', async () => {
      const late = document.createElement('p');
      dialog.appendChild(late); // what React does with a line that appears after the handle was mounted
      await act(async () => {
        await Promise.resolve();
      });
      expect(dialog.lastElementChild).toBe(strip());
    });

    it('does not put the handle back once it has been removed', async () => {
      const el = strip();
      act(() => root.unmount());
      await act(async () => {
        await Promise.resolve();
      });
      expect(el.isConnected).toBe(false);
      root = createRoot(dialog); // keep afterEach happy
    });
  });
});
