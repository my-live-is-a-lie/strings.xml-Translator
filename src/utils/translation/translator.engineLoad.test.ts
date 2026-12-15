// @vitest-environment jsdom
// The engine stack is a chunk fetched on demand, so the one failure that never existed before this split is the
// chunk itself not arriving. This pins what the app does then: the press fails loudly instead of looking broken,
// the banner goes up, and the next press tries the load again and takes the banner away.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ firstImport: true }));

// The chunk is gone the first time it is asked for: the browser reports a missing hashed file exactly like this.
vi.mock('./engineStack', () => {
  if (state.firstImport) {
    state.firstImport = false;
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
  it('fails the press, says the engine is missing, and works again on the next one', async () => {
    // The mock's own message is Vitest's; what matters is that the press rejects and the failure is reported.
    await expect(suggestTranslation('Hello', 'ar')).rejects.toThrow();
    expect(getEngineLoadFailed()).toBe(true);

    // The failed load is not kept: the next press fetches again, and a load that works clears the banner.
    const res = await suggestTranslation('Hello', 'ar');
    expect(res.text).toBe('مرحبا');
    expect(getEngineLoadFailed()).toBe(false);
  });
});
