// @vitest-environment jsdom
// One handle for the whole app, driven by the registry useDialog publishes: it lands in the dialog that is on
// top by z-index, follows dialogs opening and closing, and never touches a dialog that cannot close itself.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DialogSheetHandles } from './DialogSheetHandles';
import { getOpenDialogs, useDialog } from '../utils/editor/useDialog';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let closed: string[];

/** A dialog that registers itself the way every real one does. */
const Dialog = ({ name, onClose, z, role = 'dialog' }: { name: string; onClose: () => void; z?: number; role?: string }) => {
  const ref = useDialog<HTMLDivElement>(true, onClose);
  return (
    <div ref={ref} role={role} data-name={name} style={z === undefined ? undefined : { zIndex: z }}>
      <p>{name}</p>
    </div>
  );
};

/** A dialog inside a full-screen wrapper, the way the app builds them: the wrapper carries the z-index. */
const Wrapped = ({ name, onClose, wrapperZ, cardZ }: { name: string; onClose: () => void; wrapperZ: number; cardZ: number }) => {
  const ref = useDialog<HTMLDivElement>(true, onClose);
  return (
    <div data-wrapper={name} style={{ zIndex: wrapperZ }}>
      <div ref={ref} role="dialog" data-name={name} style={{ zIndex: cardZ }}>
        <p>{name}</p>
      </div>
    </div>
  );
};

const handles = () => Array.from(document.querySelectorAll('.sheet-handle-strip'));
const handleIn = (el: Element | null) => !!el?.querySelector('.sheet-handle-strip');
const dialogNamed = (name: string) =>
  document.querySelector(`[role="dialog"][data-name="${name}"], [role="alertdialog"][data-name="${name}"]`);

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

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 600)); // past the exit animation and the refusal check
  });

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
  expect(getOpenDialogs()).toHaveLength(0); // nothing left registered between tests
});

describe('DialogSheetHandles', () => {
  it('puts one handle in the top-most dialog by z-index, not one per dialog', () => {
    // the dialog that opened first is the one on top here, which DOM order alone would get wrong
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="over" z={50} onClose={() => closed.push('over')} />
        <Dialog name="under" z={10} onClose={() => closed.push('under')} />
      </>,
    );
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('over'))).toBe(true);
    expect(handleIn(dialogNamed('under'))).toBe(false);
  });

  it('compares dialogs by the outermost z-index, not by the highest one inside them', () => {
    // a z-[999] card inside a z-50 wrapper is still painted below a dialog whose wrapper is at z-[120]
    mount(
      <>
        <DialogSheetHandles />
        <Wrapped name="deep" wrapperZ={50} cardZ={999} onClose={() => closed.push('deep')} />
        <Wrapped name="high" wrapperZ={120} cardZ={50} onClose={() => closed.push('high')} />
      </>,
    );
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('high'))).toBe(true);
    expect(handleIn(dialogNamed('deep'))).toBe(false);
  });

  it('gives a handle to an alertdialog too', () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="confirm" role="alertdialog" onClose={() => closed.push('confirm')} />
      </>,
    );
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('confirm'))).toBe(true);
  });

  it('does not let a dialog that opens later with a lower z-index take the handle', () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="over" z={50} onClose={() => closed.push('over')} />
      </>,
    );
    expect(handleIn(dialogNamed('over'))).toBe(true);

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="over" z={50} onClose={() => closed.push('over')} />
        <Dialog name="under" z={10} onClose={() => closed.push('under')} />
      </>,
    );
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('over'))).toBe(true);
    expect(handleIn(dialogNamed('under'))).toBe(false);
  });

  it('gives a tie on z-index to the dialog that opened last', () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="first" onClose={() => closed.push('first')} />
      </>,
    );
    expect(handleIn(dialogNamed('first'))).toBe(true);

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="first" onClose={() => closed.push('first')} />
        <Dialog name="second" onClose={() => closed.push('second')} />
      </>,
    );
    expect(handleIn(dialogNamed('second'))).toBe(true);
    expect(handleIn(dialogNamed('first'))).toBe(false);
  });

  it('moves to a dialog that opens later, and back when it closes', () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
      </>,
    );
    expect(handleIn(dialogNamed('a'))).toBe(true);

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
        <Dialog name="b" onClose={() => closed.push('b')} />
      </>,
    );
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('b'))).toBe(true);

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
      </>,
    );
    expect(handles()).toHaveLength(1);
    expect(handleIn(dialogNamed('a'))).toBe(true);
  });

  it('never puts the handle on a dialog that cannot close itself, however high it sits', () => {
    const stranger = document.createElement('div');
    stranger.setAttribute('role', 'dialog');
    stranger.style.zIndex = '999';
    document.body.appendChild(stranger);
    mount(<DialogSheetHandles />);
    expect(handles()).toHaveLength(0);

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="registered" z={10} onClose={() => closed.push('registered')} />
      </>,
    );
    expect(handles()).toHaveLength(1);
    expect(handleIn(stranger)).toBe(false);
    expect(handleIn(dialogNamed('registered'))).toBe(true);
  });

  it('picks up a dialog that was already open before it mounted', () => {
    // the dialog mounts and registers first, exactly like a dialog that is open when the page loads
    const early = document.createElement('div');
    document.body.appendChild(early);
    const earlyRoot = createRoot(early);
    act(() => earlyRoot.render(<Dialog name="early" onClose={() => closed.push('early')} />));
    expect(getOpenDialogs()).toHaveLength(1);

    mount(<DialogSheetHandles />);
    expect(handles()).toHaveLength(1);
    expect(handleIn(document.querySelector('[role="dialog"]'))).toBe(true);
    act(() => earlyRoot.unmount());
  });

  it('publishes the same list until a dialog opens or closes', () => {
    const empty = getOpenDialogs();
    expect(getOpenDialogs()).toBe(empty);

    mount(<Dialog name="a" onClose={() => closed.push('a')} />);
    const one = getOpenDialogs();
    expect(one).not.toBe(empty);
    expect(one.map((dialog) => dialog.el.getAttribute('data-name'))).toEqual(['a']);
    expect(getOpenDialogs()).toBe(one);

    mount(<></>);
    expect(getOpenDialogs()).toHaveLength(0);
  });

  it('stops the page scrolling behind a dialog, and gives it back afterwards', () => {
    const root = document.documentElement;
    const body = document.body;
    expect(root.style.overflow).toBe('');
    expect(body.style.overflow).toBe('');

    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
      </>,
    );
    expect(root.style.overflow).toBe('hidden');
    // the body is locked too: on a phone the app is one viewport tall and the body takes over the scrolling
    expect(body.style.overflow).toBe('hidden');

    // a second dialog does not lock twice, and closing one of them does not unlock the page
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
        <Dialog name="b" onClose={() => closed.push('b')} />
      </>,
    );
    expect(root.style.overflow).toBe('hidden');
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="b" onClose={() => closed.push('b')} />
      </>,
    );
    expect(root.style.overflow).toBe('hidden');

    mount(<DialogSheetHandles />);
    expect(root.style.overflow).toBe('');
    expect(body.style.overflow).toBe('');
  });

  it('gives the page back the width the scrollbar took, so nothing shifts', () => {
    const root = document.documentElement;
    // a platform that draws a classic 15px scrollbar: the viewport is 15px wider once it is hidden
    Object.defineProperty(root, 'clientWidth', { configurable: true, value: window.innerWidth - 15 });
    try {
      mount(
        <>
          <DialogSheetHandles />
          <Dialog name="a" onClose={() => closed.push('a')} />
        </>,
      );
      expect(root.style.overflow).toBe('hidden');
      expect(root.style.paddingRight).toBe('15px');

      mount(<DialogSheetHandles />);
      expect(root.style.overflow).toBe('');
      expect(root.style.paddingRight).toBe('');
    } finally {
      Reflect.deleteProperty(root, 'clientWidth');
    }
  });

  it('closes the dialog it is sitting in, through that dialog’s own close path', async () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="under" z={10} onClose={() => closed.push('under')} />
        <Dialog name="over" z={50} onClose={() => closed.push('over')} />
      </>,
    );
    await press(dialogNamed('over')!.querySelector('.sheet-handle-strip')!);
    await settle();
    expect(closed).toEqual(['over']);
  });

  it('keeps the handle working when the dialog declines to close', async () => {
    mount(
      <>
        <DialogSheetHandles />
        <Dialog name="a" onClose={() => closed.push('a')} />
      </>,
    );
    const strip = dialogNamed('a')!.querySelector('.sheet-handle-strip')!;
    await press(strip);
    await settle();
    expect(closed).toEqual(['a']);
    expect(handleIn(dialogNamed('a'))).toBe(true);
    expect((dialogNamed('a') as HTMLElement).style.transform).toBe('');

    await press(strip);
    await settle();
    expect(closed).toEqual(['a', 'a']);
  });
});
