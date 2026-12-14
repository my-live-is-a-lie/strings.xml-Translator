// @vitest-environment jsdom
// The dot never polls: it appears when the browser reports the connection dropped, and it asks for real
// only when the page loads, when a connection comes back, when it is tapped, or when its tab returns.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineDot, forgetSharedProbe } from './OfflineDot';
import { tg } from '../i18n/i18n';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

const render = (target: HTMLDivElement = container) => {
  act(() => {
    root = createRoot(target);
    root.render(<OfflineDot />);
  });
};

const dot = () => container.querySelector('#offline-dot-btn');
const dotLabel = () => dot()?.getAttribute('aria-label') ?? '';

const setOnLine = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);

const fireWindow = (name: 'online' | 'offline') => {
  act(() => {
    window.dispatchEvent(new Event(name));
  });
};

const tap = () => {
  act(() => {
    dot()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

const comeBackToTab = (state: 'visible' | 'hidden' = 'visible') => {
  const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  spy.mockRestore();
};

/** Lets the promise chain behind a probe settle inside act. */
const settle = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

/** Moves the clock past the rate limit so the next ask is a real request. */
const pastTheGap = async () => {
  await act(async () => {
    vi.advanceTimersByTime(6000);
  });
};

beforeEach(() => {
  // The probe is shared by the whole page, so a case has to start from a page that has not asked yet.
  forgetSharedProbe();
  fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('OfflineDot', () => {
  it('confirms the connection once at startup, then sends nothing while it is up', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    render();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dot()).toBeNull();

    // No timer of its own: a minute of nothing still sends nothing.
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the dot when the first load finds no network even though the browser says it is online', async () => {
    setOnLine(true);
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('no network')));
    render();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dot()).not.toBeNull();
    expect(dotLabel()).toBe(tg('offline'));
  });

  it('sends nothing at startup when the browser already reports the connection is down', async () => {
    vi.useFakeTimers();
    setOnLine(false);
    render();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(dot()).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(dot()).not.toBeNull();
  });

  it('shows the dot as soon as the browser reports the connection dropped, without a request', async () => {
    setOnLine(true);
    render();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireWindow('offline');
    expect(dot()).not.toBeNull();
    expect(dotLabel()).toBe(tg('offline'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('confirms a recovered connection with one request, then hides the dot', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    render();
    await settle();
    fireWindow('offline');
    expect(dot()).not.toBeNull();

    await pastTheGap();
    fireWindow('online');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await settle();
    expect(dot()).toBeNull();
  });

  it('reuses the startup answer for a recovery that happens right after it', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    render();
    await settle();
    fireWindow('offline');
    fireWindow('online');
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dot()).toBeNull();
  });

  it('keeps the dot up when the confirming request fails', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    render();
    await settle();
    fireWindow('offline');
    await pastTheGap();
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')));
    fireWindow('online');
    await settle();
    expect(dot()).not.toBeNull();
    expect(dotLabel()).toBe(tg('offline'));
  });

  it('sends nothing for an online event that arrives while the connection is already up', async () => {
    setOnLine(true);
    render();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireWindow('online');
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shares one request between events that arrive together', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    render();
    await settle();
    await pastTheGap();
    fireWindow('offline');
    fireWindow('online');
    fireWindow('online');
    fireWindow('offline');
    fireWindow('online');
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends one request for the whole page when the header mounts the dot twice', async () => {
    setOnLine(true);
    const second = document.createElement('div');
    document.body.appendChild(second);
    render();
    render(second);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dot()).toBeNull();
    expect(second.querySelector('#offline-dot-btn')).toBeNull();
    second.remove();
  });

  it('asks once when the dot is tapped, and not again within the same few seconds', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')));
    render();
    await settle();
    expect(dot()).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await pastTheGap();
    tap();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    tap();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Past the gap, a tap asks again.
    await pastTheGap();
    tap();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('asks once when the tab comes back to the front while the dot is up', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')));
    render();
    await settle();
    await pastTheGap();
    comeBackToTab();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not ask when the tab is hidden rather than brought back', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')));
    render();
    await settle();
    await pastTheGap();
    comeBackToTab('hidden');
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not ask when the tab comes back while the connection is up', async () => {
    vi.useFakeTimers();
    setOnLine(true);
    render();
    await settle();
    await pastTheGap();
    comeBackToTab();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('drops its listeners and its answer when it goes away', async () => {
    setOnLine(true);
    let resolveFetch: (value: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (resolveFetch = resolve)));
    render();
    fireWindow('offline');
    fireWindow('online');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    fireWindow('offline');
    fireWindow('online');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFetch(new Response(null, { status: 204 }));
      await Promise.resolve();
    });
    expect(container.textContent).toBe('');
  });
});
