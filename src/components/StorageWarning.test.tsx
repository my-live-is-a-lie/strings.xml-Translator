// @vitest-environment jsdom
// The banner is the only thing standing between a failed write and a user who closes the tab believing their
// work is saved. These tests pin when it is on screen and that it is a single message, not one per edit.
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

  it('shows the message in the app language', () => {
    render();
    announce('failed');
    const [alert] = alerts();
    const text = alert.querySelector('[data-i18n="storage_not_saved"]');

    expect(text).not.toBeNull();
    // The interface starts in Arabic, so the message must not be the raw key.
    expect(text?.textContent?.trim()).toBeTruthy();
    expect(text?.textContent).not.toContain('storage_not_saved');
  });

  it('goes away by itself when a write goes through', () => {
    render();
    announce('failed');
    expect(alerts()).toHaveLength(1);

    announce('ok');
    expect(alerts()).toHaveLength(0);
  });

  it('stays a single message through a burst of failed writes', () => {
    render();
    for (let i = 0; i < 50; i++) announce('failed');
    expect(alerts()).toHaveLength(1);
  });
});
