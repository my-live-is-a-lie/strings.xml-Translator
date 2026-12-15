// @vitest-environment jsdom
// The engine is loaded on demand now, so a tab left open across a deploy can ask for a chunk the new build no
// longer has. These tests pin what the app does about it: it says the engine did not arrive (not that the key
// or the file is wrong), offers a reload, and reports the failure once however many translations hit it.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EngineLoadWarning } from './EngineLoadWarning';
import { setActiveLanguage } from '../i18n/i18n';
import {
  clearEngineLoadFailure,
  getEngineLoadFailed,
  reportEngineLoadFailure,
  resetEngineLoadFailed,
  subscribeEngineLoadFailed,
} from '../utils/translation/engineLoadNotice';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  resetEngineLoadFailed();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setActiveLanguage('en');
  resetEngineLoadFailed();
});

const render = () => act(() => root.render(<EngineLoadWarning />));
const alerts = () => container.querySelectorAll('[role="alert"]');

describe('EngineLoadWarning', () => {
  it('stays out of the way while the engine loads', () => {
    render();
    expect(alerts()).toHaveLength(0);
  });

  it('says the engine did not load, in the app language, word for word', () => {
    setActiveLanguage('ar');
    render();
    act(() => reportEngineLoadFailure());

    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].querySelector('[data-i18n="engine_load_failed"]')?.textContent?.trim()).toBe(
      'لم يتم تحميل محرّك الترجمة. ملفك سليم؛ أعد تحميل التطبيق للمتابعة.'
    );

    act(() => setActiveLanguage('en'));
    expect(alerts()[0].querySelector('[data-i18n="engine_load_failed"]')?.textContent?.trim()).toBe(
      'The translation engine did not load. Your file is fine; reload the app to continue.'
    );
  });

  it('leaves by itself when the engine arrives after all', () => {
    render();
    act(() => reportEngineLoadFailure());
    expect(alerts()).toHaveLength(1);

    act(() => clearEngineLoadFailure());

    expect(alerts()).toHaveLength(0);
    expect(getEngineLoadFailed()).toBe(false);
  });

  it('offers a reload that reloads the page', () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
    render();
    act(() => reportEngineLoadFailure());

    container.querySelector<HTMLButtonElement>('#engine-load-warning-reload')?.click();
    expect(reload).toHaveBeenCalledTimes(1);
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });
});

describe('reportEngineLoadFailure', () => {
  it('reports once, however many translations hit the same failure', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeEngineLoadFailed(listener);

    reportEngineLoadFailure();
    reportEngineLoadFailure();

    expect(getEngineLoadFailed()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('leaves the flag alone until something actually failed', () => {
    expect(getEngineLoadFailed()).toBe(false);
  });
});
