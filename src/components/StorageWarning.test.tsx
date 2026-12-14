// @vitest-environment jsdom
// The banner is the only thing standing between a failed write and a user who closes the tab believing their
// work is saved. These tests pin when it is on screen, what it says in each language, and what its
// save-a-copy button does.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  health: 'ok' as 'ok' | 'failed',
  listeners: new Set<() => void>(),
}));

vi.mock('../utils/storage/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/storage/storage')>();
  return {
    ...actual,
    getSaveHealth: () => store.health,
    subscribeSaveHealth: (listener: () => void) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
  };
});

import { StorageWarning } from './StorageWarning';
import { setActiveLanguage } from '../i18n/i18n';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const announce = (health: 'ok' | 'failed') => {
  store.health = health;
  act(() => store.listeners.forEach((listener) => listener()));
};

beforeEach(() => {
  localStorage.clear();
  store.health = 'ok';
  store.listeners.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setActiveLanguage('en');
});

const render = () => act(() => root.render(<StorageWarning />));
const alerts = () => container.querySelectorAll('[role="alert"]');

describe('StorageWarning', () => {
  it('stays out of the way while saving works', () => {
    render();
    expect(alerts()).toHaveLength(0);
  });

  it('says the work is not saved once saving fails', () => {
    render();
    announce('failed');

    expect(alerts()).toHaveLength(1);
    expect(container.textContent?.trim()).not.toBe('');
  });

  it('shows the message in the app language, word for word', () => {
    setActiveLanguage('ar');
    render();
    announce('failed');
    expect(alerts()[0].querySelector('[data-i18n="storage_not_saved"]')?.textContent?.trim()).toBe(
      'عملك لا يُحفظ. أبقِ التطبيق مفتوحاً حتى تحفظ نسخة في مكان آخر.'
    );

    act(() => setActiveLanguage('en'));
    expect(alerts()[0].querySelector('[data-i18n="storage_not_saved"]')?.textContent?.trim()).toBe(
      "Your work isn't being saved. Keep the app open until you save a copy somewhere else."
    );
  });

  it('says the copy was saved, and says so when it could not be', async () => {
    const onSaveCopy = vi.fn().mockResolvedValue(undefined);
    act(() => root.render(<StorageWarning onSaveCopy={onSaveCopy} />));
    announce('failed');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('#storage-warning-save-copy')?.click();
      await Promise.resolve();
    });
    expect(onSaveCopy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Copy saved');

    const failing = vi.fn().mockRejectedValue(new Error('blocked'));
    act(() => root.render(<StorageWarning onSaveCopy={failing} />));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#storage-warning-save-copy')?.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('The copy could not be saved');
  });

  it('does not carry a saved copy into the next outage', async () => {
    const onSaveCopy = vi.fn().mockResolvedValue(undefined);
    act(() => root.render(<StorageWarning onSaveCopy={onSaveCopy} />));
    announce('failed');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#storage-warning-save-copy')?.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Copy saved');

    announce('ok');
    announce('failed');
    expect(container.textContent).not.toContain('Copy saved');
    expect(container.textContent).toContain("Your work isn't being saved");
  });

  it('offers a save-a-copy button only while saving fails, and it is a real button', () => {
    const onSaveCopy = vi.fn();
    act(() => root.render(<StorageWarning onSaveCopy={onSaveCopy} />));
    expect(container.querySelector('#storage-warning-save-copy')).toBeNull();

    announce('failed');
    const button = container.querySelector<HTMLButtonElement>('#storage-warning-save-copy');
    expect(button).not.toBeNull();
    expect(button?.tagName).toBe('BUTTON');
    expect(button?.getAttribute('type')).toBe('button');
    expect(button?.textContent?.trim()).toBe('Save a copy');
    // A real button takes focus and is activated by Enter and Space without extra handlers.
    button?.focus();
    expect(document.activeElement).toBe(button);
    button?.click();
    expect(onSaveCopy).toHaveBeenCalledTimes(1);

    announce('ok');
    expect(container.querySelector('#storage-warning-save-copy')).toBeNull();
  });

  it('goes away by itself when a write goes through', () => {
    render();
    announce('failed');
    expect(alerts()).toHaveLength(1);

    announce('ok');
    expect(alerts()).toHaveLength(0);
  });
});
