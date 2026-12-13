// @vitest-environment jsdom
// Where the sheet handle goes: the card itself, or the single card inside a full-screen wrapper. A tall card that
// has simply reached its max-height must never be taken for a wrapper.
import { afterEach, describe, expect, it } from 'vitest';
import { SHEET_CARD_ATTR, sheetTarget } from './sheetTarget';

const size = (el: HTMLElement, width: number, height: number) => {
  el.getBoundingClientRect = () =>
    ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
};

const make = (tag: string, attrs: Record<string, string> = {}) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('sheetTarget', () => {
  it('finds nothing outside a dialog', () => {
    const plain = make('div');
    document.body.appendChild(plain);
    expect(sheetTarget(plain)).toBeNull();
    expect(sheetTarget(null)).toBeNull();
  });

  it('takes a plain dialog as the card and its parent as the backdrop, from anywhere inside it', () => {
    const backdrop = make('div');
    const dialog = make('div', { role: 'dialog' });
    const inner = make('button');
    dialog.appendChild(inner);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    expect(sheetTarget(inner)).toEqual({ card: dialog, backdrop });
  });

  it('covers alert dialogs too', () => {
    const backdrop = make('div');
    const dialog = make('div', { role: 'alertdialog' });
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    expect(sheetTarget(dialog)?.card).toBe(dialog);
  });

  it('does not take a tall card in the flow for a wrapper, even with a single child', () => {
    const backdrop = make('div');
    const dialog = make('div', { role: 'dialog' });
    dialog.appendChild(make('div'));
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    // A card that has grown to its max-height of 90dvh: tall, and holding one element, but not an overlay.
    size(dialog, window.innerWidth - 32, window.innerHeight * 0.9);
    expect(sheetTarget(dialog)).toEqual({ card: dialog, backdrop });
  });

  it('takes a full-screen fixed overlay with a single child as a wrapper around that card', () => {
    const dialog = make('div', { role: 'dialog' });
    dialog.style.position = 'fixed';
    const card = make('div');
    dialog.appendChild(card);
    document.body.appendChild(dialog);
    size(dialog, window.innerWidth, window.innerHeight);
    expect(sheetTarget(dialog)).toEqual({ card, backdrop: dialog });
  });

  it('also takes an absolutely positioned full-screen overlay', () => {
    const dialog = make('div', { role: 'dialog' });
    dialog.style.position = 'absolute';
    const card = make('div');
    dialog.appendChild(card);
    document.body.appendChild(dialog);
    size(dialog, window.innerWidth, window.innerHeight);
    expect(sheetTarget(dialog)?.card).toBe(card);
  });

  it('keeps a fixed dialog that does not cover the screen, or holds more than one element, as the card', () => {
    const small = make('div', { role: 'dialog' });
    small.style.position = 'fixed';
    small.appendChild(make('div'));
    document.body.appendChild(small);
    size(small, 400, 300);
    expect(sheetTarget(small)?.card).toBe(small);

    const busy = make('div', { role: 'dialog' });
    busy.style.position = 'fixed';
    busy.appendChild(make('div'));
    busy.appendChild(make('div'));
    document.body.appendChild(busy);
    size(busy, window.innerWidth, window.innerHeight);
    expect(sheetTarget(busy)?.card).toBe(busy);
  });

  it('trusts a card the dialog marks itself, whatever it looks like', () => {
    const backdrop = make('div');
    const dialog = make('div', { role: 'dialog' });
    const header = make('div');
    const card = make('section', { [SHEET_CARD_ATTR]: '' });
    dialog.appendChild(header);
    dialog.appendChild(card);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    size(dialog, 300, 200);
    expect(sheetTarget(card)).toEqual({ card, backdrop: dialog });
  });
});
