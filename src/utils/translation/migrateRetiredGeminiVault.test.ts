// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// A ready encrypted vault: keys live in the secret store, not in the saved JSON.
const store = new Map<string, string>();
const secrets = new Map<string, string>([['g1', 'AIza-secret']]);
vi.mock('../storage/storage', () => ({
  getStoredItem: (k: string) => store.get(k) ?? null,
  setStoredItem: (k: string, v: string) => void store.set(k, v),
  removeStoredItem: (k: string) => void store.delete(k),
  getSecret: (id: string) => secrets.get(id),
  setSecret: (id: string, v: string) => void secrets.set(id, v),
  deleteSecret: (id: string) => void secrets.delete(id),
  isSecretVaultReady: () => true,
  isStorageInitialized: () => true,
}));

import { getCustomProviders, migrateRetiredGeminiModels } from './translatorCore';

describe('migrateRetiredGeminiModels with a ready vault', () => {
  it('keeps the API key in the vault and out of the saved JSON', () => {
    store.set(
      'custom_translation_providers_v1',
      JSON.stringify([{ id: 'g1', name: 'Gemini', type: 'gemini', model: 'gemini-2.5-pro' }])
    );
    migrateRetiredGeminiModels();
    const [p] = getCustomProviders();
    expect(p.model).toBe('gemini-3.8-flash');
    expect(p.apiKey).toBe('AIza-secret');
    expect(secrets.get('g1')).toBe('AIza-secret');
    expect(store.get('custom_translation_providers_v1')).not.toContain('AIza-secret');
  });
});
