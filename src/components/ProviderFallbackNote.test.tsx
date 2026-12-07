// @vitest-environment jsdom
// The note itself: it names the engine that answered, and it can be closed for the session.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderFallbackNote } from './ProviderFallbackNote';
import {
  dismissProviderFallback,
  reportProviderFallback,
  resetProviderFallbackNotice,
} from '../utils/translation/providerFallbackNotice';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  resetProviderFallbackNotice();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = () => {
  act(() => {
    root = createRoot(container);
    root.render(<ProviderFallbackNote />);
  });
};

describe('ProviderFallbackNote', () => {
  it('stays out of the way until a free engine answers for the chosen provider', () => {
    render();
    expect(container.textContent).toBe('');
  });

  it('names the provider and every engine that received the text, in the app language', () => {
    reportProviderFallback('LibreTranslate', ['google', 'mymemory']);
    render();
    expect(container.textContent).toContain('LibreTranslate');
    expect(container.textContent).toContain('ترجمة جوجل');
    expect(container.textContent).toContain('ذاكرة الترجمة التشاركية');
    expect(container.textContent).toContain(' وأ');
  });

  it('names a single engine when only one was called', () => {
    reportProviderFallback('LibreTranslate', ['mymemory']);
    render();
    expect(container.textContent).toContain('ذاكرة الترجمة التشاركية');
    expect(container.textContent).not.toContain('ترجمة جوجل');
  });

  it('closes for the session and does not come back', () => {
    reportProviderFallback('LibreTranslate', ['google', 'mymemory']);
    render();
    const close = container.querySelector('button');
    expect(close).not.toBeNull();
    act(() => {
      close!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toBe('');

    // A later skip in the same session stays quiet.
    reportProviderFallback('LibreTranslate', ['mymemory']);
    act(() => {
      root.render(<ProviderFallbackNote />);
    });
    expect(container.textContent).toBe('');
    dismissProviderFallback();
  });
});
