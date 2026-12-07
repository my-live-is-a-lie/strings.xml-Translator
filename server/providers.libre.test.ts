import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock('./safeHttp', async (importOriginal) => {
  const real = await importOriginal<typeof import('./safeHttp')>();
  return { ...real, safeJsonGet: get, safeJsonPost: post };
});

import { checkLibreInstance } from './providers';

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
});

describe('checkLibreInstance', () => {
  it('translates nothing when no key was typed', async () => {
    await expect(checkLibreInstance(base)).resolves.toEqual({ targets: ['ar', 'fr'], keysEnabled: true, charLimit: 2000 });
    expect(post).not.toHaveBeenCalled();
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
