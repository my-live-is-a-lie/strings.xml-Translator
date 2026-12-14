// @vitest-environment jsdom
// A dialog is kept out of the tree until it is first opened, so its code is not fetched at startup. It has to
// stay mounted after that, because the dialogs keep their state (and their closing motion) while closed.
import React, { act, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useEverOpened } from './useEverOpened';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function Harness() {
  const [open, setOpen] = useState(false);
  const everOpened = useEverOpened(open);
  return (
    <div>
      <button type="button" onClick={() => setOpen((value) => !value)}>
        toggle
      </button>
      <p>{`open=${open} mounted=${everOpened}`}</p>
    </div>
  );
}

const toggle = () => {
  const button = container.querySelector('button');
  if (!button) throw new Error('the toggle button is missing');
  button.click();
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('useEverOpened', () => {
  it('is false until the dialog opens, then stays true after it closes', () => {
    act(() => root.render(<Harness />));
    expect(container.querySelector('p')?.textContent).toBe('open=false mounted=false');

    act(toggle);
    expect(container.querySelector('p')?.textContent).toBe('open=true mounted=true');

    act(toggle);
    expect(container.querySelector('p')?.textContent).toBe('open=false mounted=true');
  });
});
