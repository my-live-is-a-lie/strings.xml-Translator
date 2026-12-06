// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initStorage } from '../storage/storage';
import {
  dropRemovedProviders,
  getActiveProviderId,
  getCustomProviders,
  migrateRemovedProviders,
  pendingSecretDeletes,
  saveCustomProviders,
  setActiveProviderId,
} from './translatorCore';
import type { ProviderEngineType, TranslationProviderConfig } from './translatorCore';

// Saved data can still hold an engine the app no longer has, so the type is forced here.
const oldType = (type: string) => type as unknown as ProviderEngineType;

const prov = (over: Partial<TranslationProviderConfig>): TranslationProviderConfig => ({
  id: 'p1',
  name: 'Provider',
  type: 'gemini',
  ...over,
});

describe('migrateRemovedProviders', () => {
  beforeAll(() => initStorage());
  beforeEach(() => localStorage.clear());

  it('drops the providers that are no longer part of the app and keeps the rest', () => {
    saveCustomProviders([
      prov({ id: 'y', name: 'Yandex Cloud Translate', type: oldType('yandex') }),
      prov({ id: 'a', name: 'Microsoft Azure Translator', type: oldType('microsoft') }),
      prov({ id: 'g', name: 'Google Cloud', type: oldType('google_cloud') }),
      prov({ id: 'o', name: 'OpenAI', type: oldType('openai') }),
      prov({ id: 'd', name: 'DeepL API', type: 'deepl' }),
    ]);
    migrateRemovedProviders();
    expect(getCustomProviders().map((p) => p.id)).toEqual(['d']);
  });

  it('leaves a list without them untouched', () => {
    saveCustomProviders([prov({ id: 'd', type: 'deepl' })]);
    migrateRemovedProviders();
    expect(getCustomProviders()).toHaveLength(1);
  });

  it('falls back to the built-in engine when the selected provider is gone', () => {
    saveCustomProviders([prov({ id: 'y', type: oldType('yandex') })]);
    setActiveProviderId('y');
    migrateRemovedProviders();
    expect(getActiveProviderId()).toBe('google');
  });

  it('clears the selection when the saved OpenAI provider is gone', () => {
    saveCustomProviders([prov({ id: 'o', name: 'OpenAI', type: oldType('openai') })]);
    setActiveProviderId('o');
    migrateRemovedProviders();
    expect(getActiveProviderId()).toBe('google');
  });

  it('caps the pending ids and keeps the newest', () => {
    const many = Array.from({ length: 60 }, (_, i) => `id${i}`);
    const kept = pendingSecretDeletes([], many);
    expect(kept).toHaveLength(50);
    expect(kept[kept.length - 1]).toBe('id59');
    expect(kept).not.toContain('id0');
  });

  it('never records the same id twice', () => {
    expect(pendingSecretDeletes(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('is pure over the list it is given', () => {
    const list = [prov({ id: 'y', type: oldType('yandex') }), prov({ id: 'd', type: 'deepl' })];
    expect(dropRemovedProviders(list).map((p) => p.id)).toEqual(['d']);
  });
});
