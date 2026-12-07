import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock('./safeHttp', async (importOriginal) => {
  const real = await importOriginal<typeof import('./safeHttp')>();
  return { ...real, safeJsonGet: get, safeJsonPost: post };
});

import { checkLibreInstance, libreProviderTestReply } from './providers';

const base = new URL('https://libre.example.com');
const LANGUAGES = [{ code: 'en', name: 'English', targets: ['ar', 'fr'] }];

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (_b: URL, path: string) =>
    path === '/languages'
      ? { status: 200, json: LANGUAGES }
      : { status: 200, json: { apiKeys: true, charLimit: 2000 } }
  );
  // A keyless probe (keys enabled, no key typed) answers fine unless a test says otherwise.
  post.mockResolvedValue({ status: 200, json: { translatedText: 'Save' } });
});

describe('checkLibreInstance', () => {
  it('translates nothing when the instance runs without keys', async () => {
    get.mockImplementation(async (_b: URL, path: string) =>
      path === '/languages'
        ? { status: 200, json: LANGUAGES }
        : { status: 200, json: { apiKeys: false, charLimit: 2000 } }
    );
    await expect(checkLibreInstance(base)).resolves.toEqual({ targets: ['ar', 'fr'], keysEnabled: false, charLimit: 2000 });
    expect(post).not.toHaveBeenCalled();
  });

  it('asks once without a key when the instance runs with keys, and fails when it refuses', async () => {
    post.mockResolvedValue({
      status: 400,
      json: { error: 'Visit https://portal.libretranslate.com to get an API key' },
    });
    await expect(checkLibreInstance(base)).rejects.toMatchObject({ kind: 'provider-error', message: expect.stringContaining('requires an API key') });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][2]).toMatchObject({ q: 'Save', source: 'en', target: 'ar' });
    expect(post.mock.calls[0][2]).not.toHaveProperty('api_key');
  });

  it('passes the keyless check when the probe answers, and does not fail on a busy instance', async () => {
    post.mockResolvedValueOnce({ status: 200, json: { translatedText: 'Save' } });
    await expect(checkLibreInstance(base)).resolves.toMatchObject({ keysEnabled: true });
    post.mockResolvedValueOnce({ status: 429, json: { error: 'Slowdown' } });
    await expect(checkLibreInstance(base)).resolves.toBeTruthy();
  });

  it('fails a 401 without a key the same way', async () => {
    post.mockResolvedValue({ status: 401, json: { error: 'Unauthorized' } });
    await expect(checkLibreInstance(base, 'none')).rejects.toMatchObject({ kind: 'provider-error', message: expect.stringContaining('requires an API key') });
  });

  it('probes with the typed key and fails when the instance rejects it', async () => {
    post.mockResolvedValue({ status: 400, json: { error: 'Invalid API key' } });
    await expect(checkLibreInstance(base, 'typo')).rejects.toMatchObject({ kind: 'invalid-key' });
    expect(post.mock.calls[0][1]).toBe('/translate');
    expect(post.mock.calls[0][2]).toMatchObject({ q: 'Save', source: 'en', target: 'ar', api_key: 'typo' });
  });

  it('accepts a good key, and does not fail because the instance is busy', async () => {
    post.mockResolvedValueOnce({ status: 200, json: { translatedText: 'حفظ' } });
    await expect(checkLibreInstance(base, 'good')).resolves.toMatchObject({ keysEnabled: true });
    post.mockResolvedValueOnce({ status: 429, json: { error: 'Slowdown' } });
    await expect(checkLibreInstance(base, 'good')).resolves.toBeTruthy();
    post.mockRejectedValueOnce(new Error('Timeout'));
    await expect(checkLibreInstance(base, 'good')).resolves.toBeTruthy();
  });
});

describe('libreProviderTestReply: what POST /api/providers/test answers for LibreTranslate', () => {
  it('answers with what the instance reported', async () => {
    post.mockResolvedValue({ status: 200, json: { translatedText: 'Save' } });
    const reply = await libreProviderTestReply('https://libre.example.com', '');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      success: true,
      matched: true,
      detectedType: 'libretranslate',
      libreInstance: { targets: ['ar', 'fr'], keysEnabled: true, charLimit: 2000 },
    });
    // Keys are on and none was typed: the check asks once without a key instead of passing blind.
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('falls back to the public instance when no URL was typed', async () => {
    const reply = await libreProviderTestReply('', '');
    expect(reply.status).toBe(200);
    expect(get.mock.calls[0][0].origin).toBe('https://libretranslate.com');
  });

  it('keeps a rejected key as a key problem, not a generic failure', async () => {
    post.mockResolvedValue({ status: 403, json: { error: 'Invalid API key' } });
    const reply = await libreProviderTestReply('https://libre.example.com', 'typo');
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ success: false, matched: false, errorKind: 'invalid-key' });
  });

  it('refuses an address it may not reach, before any request', async () => {
    const reply = await libreProviderTestReply('http://127.0.0.1:8080', '');
    expect(reply.status).toBe(400);
    expect(String(reply.body.error)).toContain('https');
    expect(get).not.toHaveBeenCalled();
  });

  it('words a dead instance in a way the user can act on', async () => {
    get.mockRejectedValue(new TypeError('fetch failed'));
    const reply = await libreProviderTestReply('https://gone.example.com', '');
    expect(reply.status).toBe(400);
    expect(String(reply.body.error)).toContain('Could not reach the provider from the server');
  });
});
