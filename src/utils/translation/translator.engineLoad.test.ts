// @vitest-environment jsdom
// The engine stack is a chunk fetched on demand, so the one failure that never existed before this split is the
// chunk itself not arriving. These tests pin what the app does then: it reports it once, in a way the interface
// can show, and it does not keep a failed load for the rest of the session.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ failures: 1 }));

// The chunk is gone: the first import rejects the way the browser reports a missing hashed file.
vi.mock('./engineStack', () => {
  if (state.failures > 0) {
    state.failures -= 1;
    throw new Error('Failed to fetch dynamically imported module: https://app.test/assets/engineStack-OLD.js');
  }
  return {
    translateSingleSegment: async () => ({ text: 'مرحبا', source: 'google' }),
    hasMultilineIcuBlock: () => false,
    validatePlaceholders: () => ({ valid: true }),
  };
});

import { suggestTranslation } from './translator';
import { getEngineLoadFailed, resetEngineLoadFailed } from './engineLoadNotice';

beforeEach(() => {
  resetEngineLoadFailed();
});

describe('a translation whose engine chunk did not arrive', () => {
  it('reports the failure instead of leaving the press looking broken', async () => {
    // The mock's own message is Vitest's; what matters is that the press rejects and the failure is reported.
    await expect(suggestTranslation('Hello', 'ar')).rejects.toThrow();
    expect(getEngineLoadFailed()).toBe(true);
  });

  it('tries the load again on the next press rather than failing for the session', async () => {
    const res = await suggestTranslation('Hello', 'ar');
    expect(res.text).toBe('مرحبا');
  });
});
