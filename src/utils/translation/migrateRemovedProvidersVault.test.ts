// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A vault whose readiness the test controls, plus the secret store it writes to.
const store = new Map<string, string>();
const secrets = new Map<string, string>();
let vaultReady = false;

vi.mock('../storage/storage', () => ({
  getStoredItem: (k: string) => store.get(k) ?? null,
  setStoredItem: (k: string, v: string) => void store.set(k, v),
  removeStoredItem: (k: string) => void store.delete(k),
  getSecret: (id: string) => secrets.get(id),
  setSecret: (id: string, v: string) => void secrets.set(id, v),
  deleteSecret: (id: string) => void secrets.delete(id),
  isSecretVaultReady: () => vaultReady,
  isStorageInitialized: () => true,
}));

import { getCustomProviders, migrateRemovedProviders, readPendingSecretDeletes } from './translatorCore';

const LIST_KEY = 'custom_translation_providers_v1';
const PENDING_KEY = 'pending_provider_secret_deletes_v1';

const savedOpenAi = () =>
  store.set(LIST_KEY, JSON.stringify([{ id: 'o', name: 'OpenAI', type: 'openai' }]));

describe('migrateRemovedProviders without a ready vault', () => {
  beforeEach(() => {
    store.clear();
    secrets.clear();
    vaultReady = false;
  });

  it('drops the card, leaves the key, and records the id for a later launch', () => {
    savedOpenAi();
    secrets.set('o', 'sk-secret');
    migrateRemovedProviders();
    expect(getCustomProviders()).toEqual([]);
    expect(secrets.get('o')).toBe('sk-secret');
    expect(readPendingSecretDeletes()).toEqual(['o']);
  });

  it('deletes the key on the first launch whose vault is ready, then forgets the id', () => {
    savedOpenAi();
    secrets.set('o', 'sk-secret');
    migrateRemovedProviders();
    vaultReady = true;
    migrateRemovedProviders();
    expect(secrets.has('o')).toBe(false);
    expect(readPendingSecretDeletes()).toEqual([]);
    expect(store.has(PENDING_KEY)).toBe(false);
  });

  it('keeps the id while the vault stays unavailable', () => {
    store.set(PENDING_KEY, JSON.stringify(['o']));
    secrets.set('o', 'sk-secret');
    migrateRemovedProviders();
    expect(secrets.get('o')).toBe('sk-secret');
    expect(readPendingSecretDeletes()).toEqual(['o']);
  });
});
