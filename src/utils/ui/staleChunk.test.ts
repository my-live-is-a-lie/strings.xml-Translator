// @vitest-environment jsdom
// A chunk that did not arrive and a network hiccup look the same to the browser, so the app decides what to do
// from the message plus whether the server is now serving a different build. These tests pin both halves, and
// the guard that keeps a broken build from reloading the page in a loop.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isChunkLoadFailure, reloadIfStaleChunk } from './staleChunk';

const entryScript = (src: string) => {
  document.head.innerHTML = `<script type="module" src="${src}"></script>`;
};

beforeEach(() => {
  sessionStorage.clear();
  entryScript('/assets/index-OLD.js');
});

afterEach(() => {
  vi.restoreAllMocks();
  document.head.innerHTML = '';
  sessionStorage.clear();
});

describe('isChunkLoadFailure', () => {
  it('recognises what the browser says when a chunk is gone', () => {
    expect(isChunkLoadFailure(new Error('Failed to fetch dynamically imported module: https://x/assets/a.js'))).toBe(true);
    expect(isChunkLoadFailure(new Error('Importing a module script failed.'))).toBe(true);
  });

  it('leaves a real error inside the code alone', () => {
    expect(isChunkLoadFailure(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadFailure('boom')).toBe(false);
  });
});

describe('reloadIfStaleChunk', () => {
  it('reloads when the server now serves a different build', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '<script type="module" src="/assets/index-NEW.js"></script>',
    }));

    const reloaded = await reloadIfStaleChunk(new Error('Failed to fetch dynamically imported module'));

    expect(reloaded).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves the page alone when the build did not change', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '<script type="module" src="/assets/index-OLD.js"></script>',
    }));

    const reloaded = await reloadIfStaleChunk(new Error('Failed to fetch dynamically imported module'));

    expect(reloaded).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload twice inside the guard window', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '<script type="module" src="/assets/index-NEW.js"></script>',
    }));

    expect(await reloadIfStaleChunk(new Error('Failed to fetch dynamically imported module'))).toBe(true);
    expect(await reloadIfStaleChunk(new Error('Failed to fetch dynamically imported module'))).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignores an error that is not about a chunk', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    expect(await reloadIfStaleChunk(new Error('quota exceeded'))).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});
