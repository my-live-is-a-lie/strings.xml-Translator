// @vitest-environment jsdom
// One handle for the whole app: it lands in the dialog that is on top, moves when a dialog opens or closes, and
// still finds a dialog that was already in the DOM before useDialog got round to registering its close callback.
import { act, useLayoutEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogSheetHandles } from './DialogSheetHandles';
import { useDialog } from '../utils/editor/useDialog';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let closed: string[];

/** A dialog that registers itself the way every real one does. */
const Dialog = ({ name, onClose }: { name: string; onClose: () => void }) => {
  const ref = useDialog<HTMLDivElement>(true, onClose);
  return (
    <div ref={ref} role="dialog" data-name={name}>
      <p>{name}</p>
    </div>
  );
};

/** Registers an element that is already in the DOM, which is what a dialog open at page load looks like. */
const Register = ({ el, onClose }: { el: HTMLElement; onClose: () => void }) => {
  const ref = useDialog<HTMLDivElement>(true, onClose);
  // The element was already in the DOM when this mounted: point the hook at it in a layout effect, which runs
  // before the hook's own registration effect, and that is the frame the real race happens in.
  useLayoutEffect(() => {
    ref.current = el as HTMLDivElement;
  }, [el, ref]);
  return null;
};

const frame = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });

const handles = () => Array.from(document.querySelectorAll('.sheet-handle-strip'));
const handleIn = (el: Element | null) => !!el?.querySelector('.sheet-handle-strip');
const dialogNamed = (name: string) => document.querySelector(`[role="dialog"][data-name="${name}"]`);

const mount = (node: React.ReactNode) => {
  act(() => root.render(<>{node}</>));
};

const press = async (el: Element) => {
  const fire = (type: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: 'touch', button: 0, clientX: 100, clientY: 500 });
    act(() => {
      el.dispatchEvent(event);
    });
  };
  fire('pointerdown');
  fire('pointerup');
};

beforeEach(() => {
  closed = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

describe('DialogSheetHandles', () => {
  it('puts one handle in the top-most dialog, not one per dialog', async () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
        <Dialog name="b" onClose={() => closed.push('b')} />
      </>,
    );
    await frame();
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('b'))).toBe(true);
    expect(handleIn(dialogNamed('a'))).toBe(false);
  });

  it('moves to a dialog that opens later, and back when it closes', async () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
      </>,
    );
    await frame();
    expect(handleIn(dialogNamed('a'))).toBe(true);

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
        <Dialog name="b" onClose={() => closed.push('b')} />
      </>,
    );
    await frame();
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('b'))).toBe(true);

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
      </>,
    );
    await frame();
    expect(handleIn(dialogNamed('a'))).toBe(true);
  });

  it('leaves a dialog alone when it never registered a close callback', async () => {
    const stranger = document.createElement('div');
    stranger.setAttribute('role', 'dialog');
    document.body.appendChild(stranger);
    mount(<DialogSheetHandles />);
    await frame();
    await frame();
    expect(handles()).toHaveLength(0);
    expect(handleIn(stranger)).toBe(false);
  });

  it('finds a dialog that was in the DOM a frame before it registered', async () => {
    const early = document.createElement('div');
    early.setAttribute('role', 'dialog');
    document.body.appendChild(early);
    mount(<DialogSheetHandles />);
    await frame(); // scanned while the dialog was still unregistered, and asked for another look
    expect(handles()).toHaveLength(0);

    const late = createRoot(early);
    act(() => late.render(<Register el={early} onClose={() => closed.push('early')} />));
    await frame();
    await frame();
    expect(handleIn(early)).toBe(true);
    act(() => late.unmount());
  });

  it('drops the frame it was going to look again on when it unmounts', async () => {
    const stranger = document.createElement('div');
    stranger.setAttribute('role', 'dialog');
    document.body.appendChild(stranger);
    const cancel = vi.spyOn(globalThis, 'cancelAnimationFrame');
    try {
      mount(<DialogSheetHandles />);
      await frame(); // the unregistered dialog made it ask for another look
      expect(cancel).not.toHaveBeenCalled();

      act(() => root.unmount());
      expect(cancel).toHaveBeenCalled();
      await frame();
      await frame();
      expect(handles()).toHaveLength(0);
    } finally {
      cancel.mockRestore();
      root = createRoot(host); // keep afterEach happy
    }
  });

  it('closes the dialog it is sitting in, through that dialog’s own close path', async () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
        <Dialog name="b" onClose={() => closed.push('b')} />
      </>,
    );
    await frame();
    await press(dialogNamed('b')!.querySelector('.sheet-handle-strip')!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(closed).toEqual(['b']);
  });

  it('keeps the handle working when the dialog declines to close', async () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
      </>,
    );
    await frame();
    const strip = dialogNamed('a')!.querySelector('.sheet-handle-strip')!;
    await press(strip);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600)); // past the exit and the refusal check
    });
    expect(closed).toEqual(['a']);
    expect(handleIn(dialogNamed('a'))).toBe(true);
    expect((dialogNamed('a') as HTMLElement).style.transform).toBe('');

    await press(strip);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(closed).toEqual(['a', 'a']);
  });
});
