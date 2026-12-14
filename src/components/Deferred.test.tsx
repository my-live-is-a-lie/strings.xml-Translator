// @vitest-environment jsdom
// A screen that loads on demand can fail to arrive: its chunk request can fail on a flaky connection, or a tab
// left open across a deploy can ask for a chunk hash the new build no longer has. These tests pin that the rest
// of the app survives either way, that the import is tried twice, and that a stale chunk reloads the page once
// instead of looping.
import React, { act, lazy } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Deferred, withRetry } from './Deferred';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // React logs every caught render error; the tests below trigger them on purpose.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

function Boom(): React.ReactElement {
  throw new Error('the screen could not be built');
}

/** Waits out the retry delay in `withRetry` and lets React commit whatever arrived. */
async function settle(ms = 600): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe('Deferred', () => {
  it('drops the screen that failed and keeps the rest of the app on screen', () => {
    act(() => {
      root.render(
        <div>
          <p>shell</p>
          <Deferred>
            <Boom />
          </Deferred>
          <p>strings list</p>
        </div>,
      );
    });

    expect(container.textContent).toBe('shellstrings list');
  });

  it('reloads the page once when a chunk of the old build is gone', () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });

    function Stale(): React.ReactElement {
      throw new Error('Failed to fetch dynamically imported module: /assets/ExportModal-abc123.js');
    }

    act(() => {
      root.render(
        <Deferred>
          <Stale />
        </Deferred>,
      );
    });

    expect(reload).toHaveBeenCalledTimes(1);

    // A second failure right after the reload must not loop the page.
    const second = document.createElement('div');
    document.body.appendChild(second);
    const secondRoot = createRoot(second);
    act(() => {
      secondRoot.render(
        <Deferred>
          <Stale />
        </Deferred>,
      );
    });
    expect(reload).toHaveBeenCalledTimes(1);
    act(() => secondRoot.unmount());
    second.remove();
  });

  it('does not reload for an ordinary render error', () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });

    act(() => {
      root.render(
        <Deferred>
          <Boom />
        </Deferred>,
      );
    });

    expect(reload).not.toHaveBeenCalled();
  });
});

describe('withRetry', () => {
  it('asks for the chunk a second time, and the screen arrives', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({ default: () => <p>export dialog</p> });
    const Screen = lazy(withRetry(load));

    act(() => {
      root.render(
        <Deferred>
          <Screen />
        </Deferred>,
      );
    });
    await settle();

    expect(load).toHaveBeenCalledTimes(2);
    expect(container.textContent).toBe('export dialog');
  });

  it('gives up after the second failure and leaves the screen out', async () => {
    const load = vi.fn().mockRejectedValue(new Error('network down'));
    const Screen = lazy(withRetry(load));

    act(() => {
      root.render(
        <div>
          <p>shell</p>
          <Deferred>
            <Screen />
          </Deferred>
        </div>,
      );
    });
    await settle();

    expect(load).toHaveBeenCalledTimes(2);
    expect(container.textContent).toBe('shell');
  });
});
