// @vitest-environment jsdom
// What the app tells the user about the translation server: the probe's three answers, and which providers
// need one at all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const isNativeApp = vi.hoisted(() => vi.fn(() => false));

vi.mock('./translatorCore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./translatorCore')>();
  return { ...actual, isNativeApp, API_BASE: '' };
});

import { cachedServerState, probeTranslationServer, providerNeedsServer, resetServerCapability } from './serverCapability';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  resetServerCapability();
  isNativeApp.mockReturnValue(false);
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('probeTranslationServer', () => {
  it('finds the server when its health route answers as it does', async () => {
    const fetchMock = vi.fn(async (_url: string) => json(200, { status: 'ok', uptimeSeconds: 12 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(probeTranslationServer()).resolves.toBe('server');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/health');
  });

  it('reports no server when the host has no such route', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 405 })));
    await expect(probeTranslationServer()).resolves.toBe('no-server');
  });

  it('reports no server when a static host answers with its own page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html><html><body>app</body></html>', { status: 200 }))
    );
    await expect(probeTranslationServer()).resolves.toBe('no-server');
  });

  it('says unknown, not no-server, when nothing answers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    await expect(probeTranslationServer()).resolves.toBe('unknown');
  });

  it('says unknown for a server that is up but unwell', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad gateway', { status: 502 })));
    await expect(probeTranslationServer()).resolves.toBe('unknown');
  });

  it('asks once per session, and shares one answer between callers', async () => {
    const fetchMock = vi.fn(async () => json(200, { status: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);
    const [a, b] = await Promise.all([probeTranslationServer(), probeTranslationServer()]);
    expect([a, b]).toEqual(['server', 'server']);
    await probeTranslationServer();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cachedServerState()).toBe('server');
  });

  it('does not ask at all in the Android app, where the providers are called directly', async () => {
    isNativeApp.mockReturnValue(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(probeTranslationServer()).resolves.toBe('server');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('providerNeedsServer', () => {
  it.each(['deepl', 'lara', 'libretranslate', 'DeepL'])('is true for %s', (engine) => {
    expect(providerNeedsServer(engine)).toBe(true);
  });

  it.each(['gemini', 'google', 'mymemory', 'auto', '', undefined, null])('is false for %s', (engine) => {
    expect(providerNeedsServer(engine as string | undefined | null)).toBe(false);
  });
});
