// @vitest-environment jsdom
// A screen that loads on demand can fail to arrive: its chunk request can fail on a flaky connection, or a tab
// left open across a deploy can ask for a chunk hash the new build no longer has. These tests pin what happens
// then: the rest of the app keeps working, the screen's place offers a retry that really loads it, a stale chunk
// reloads the page once, and a bug inside a screen still reaches the app's own error screen.
import React, { Component, act, type ReactNode } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Deferred, lazyScreen } from './Deferred';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // The page's own entry script, which is what the stale-build check compares against.
  const entryScript = document.createElement('script');
  entryScript.type = 'module';
  entryScript.src = LOADED_ENTRY;
  entryScript.dataset.testEntry = '1';
  document.head.appendChild(entryScript);
  // React logs every caught render error; the tests below trigger them on purpose.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  document.querySelectorAll('script[data-test-entry]').forEach((node) => node.remove());
});


/** Waits out the retry delay inside `lazyScreen` and lets React commit whatever arrived. */
async function settle(ms = 700): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function stubReload(): ReturnType<typeof vi.fn> {
  const reload = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
  return reload;
}

// The entry chunk the test page "loaded", and the one the server now serves.
const LOADED_ENTRY = '/assets/index-OLD.js';

function stubServerBuild(entry: string): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      text: async () => `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head></html>`,
    }),
  );
}

function Boom(): React.ReactElement {
  throw new Error('a bug in the screen');
}

describe('lazyScreen', () => {
  it('shows a retry in the place of a screen whose code did not arrive, and leaves the rest alone', async () => {
    const Screen = lazyScreen(() => Promise.reject(new Error('network down')));

    act(() => {
      root.render(
        <div>
          <p>shell</p>
          <Deferred>
            <Screen />
          </Deferred>
          <p>strings list</p>
        </div>,
      );
    });
    await settle();

    expect(container.textContent).toContain('shell');
    expect(container.textContent).toContain('strings list');
    expect(container.textContent).toContain('This part did not load');
    expect(container.querySelector('button')?.textContent).toContain('Try again');
  });

  it('loads the screen when the retry button is pressed', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({ default: () => <p>export dialog</p> });
    const Screen = lazyScreen(load);

    act(() => {
      root.render(
        <Deferred>
          <Screen />
        </Deferred>,
      );
    });
    await settle();

    expect(container.textContent).toContain('This part did not load');

    act(() => {
      container.querySelector('button')?.click();
    });
    await settle();

    expect(container.textContent).toBe('export dialog');
    expect(load).toHaveBeenCalledTimes(3); // two attempts, then the retry
  });

  it('passes the props to a screen that has already been loaded once', async () => {
    // The second open of a dialog re-uses the loaded screen; its props must still arrive (a bare component
    // function handed to useState as an initial value would be called instead of stored).
    const Screen = lazyScreen(async () => ({ default: ({ label }: { label: string }) => <p>{label}</p> }));

    act(() => {
      root.render(
        <Deferred>
          <Screen label="first open" />
        </Deferred>,
      );
    });
    await settle(150);
    expect(container.textContent).toBe('first open');

    act(() => root.unmount());
    root = createRoot(container);
    act(() => {
      root.render(
        <Deferred>
          <Screen label="second open" />
        </Deferred>,
      );
    });
    await settle(150);
    expect(container.textContent).toBe('second open');
  });

  it('reloads the page once when the server now serves a different build', async () => {
    const reload = stubReload();
    stubServerBuild('/assets/index-NEW.js');
    const Screen = lazyScreen(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module: /assets/ExportModal-abc123.js')),
    );

    act(() => {
      root.render(
        <Deferred>
          <Screen />
        </Deferred>,
      );
    });
    await settle();

    expect(reload).toHaveBeenCalledTimes(1);

    // A second failure right after the reload must not loop the page.
    const second = document.createElement('div');
    document.body.appendChild(second);
    const secondRoot = createRoot(second);
    act(() => {
      secondRoot.render(
        <Deferred>
          <Screen />
        </Deferred>,
      );
    });
    await settle();

    expect(reload).toHaveBeenCalledTimes(1);
    act(() => secondRoot.unmount());
    second.remove();
  });

  it('keeps the page when the same build is served: a failed chunk is a network hiccup, not a deploy', async () => {
    const reload = stubReload();
    stubServerBuild('/assets/index-OLD.js'); // the entry this page loaded
    const Screen = lazyScreen(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module: /assets/ExportModal-abc123.js')),
    );

    act(() => {
      root.render(
        <Deferred>
          <Screen />
        </Deferred>,
      );
    });
    await settle();

    expect(reload).not.toHaveBeenCalled();
    expect(container.textContent).toContain('This part did not load');
  });

  it('keeps the page when the page cannot be fetched at all', async () => {
    const reload = stubReload();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const Screen = lazyScreen(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module: /assets/ExportModal-abc123.js')),
    );

    act(() => {
      root.render(
        <Deferred>
          <Screen />
        </Deferred>,
      );
    });
    await settle();

    expect(reload).not.toHaveBeenCalled();
    expect(container.textContent).toContain('This part did not load');
  });
});

describe('Deferred', () => {
  it('sends a bug inside a screen to the app error screen instead of swallowing it', () => {
    class AppErrorScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? <p>something went wrong</p> : this.props.children;
      }
    }

    act(() => {
      root.render(
        <AppErrorScreen>
          <div>
            <p>shell</p>
            <Deferred>
              <Boom />
            </Deferred>
          </div>
        </AppErrorScreen>,
      );
    });

    expect(container.textContent).toBe('something went wrong');
  });
});
