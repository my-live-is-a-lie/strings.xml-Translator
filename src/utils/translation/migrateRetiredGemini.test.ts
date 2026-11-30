// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initStorage } from '../storage/storage';
import {
  getCustomProviders,
  migrateRetiredGeminiModels,
  moveOffRetiredGeminiModel,
  saveCustomProviders,
} from './translatorCore';
import type { TranslationProviderConfig } from './translatorCore';

const gem = (over: Partial<TranslationProviderConfig>): TranslationProviderConfig => ({
  id: 'g1',
  name: 'Gemini',
  type: 'gemini',
  ...over,
});

describe('migrateRetiredGeminiModels', () => {
  beforeAll(() => initStorage());
  beforeEach(() => localStorage.clear());

  it('moves gemini-2.5-pro to gemini-3.8-flash and drops minimal (3.8 rejects it)', () => {
    saveCustomProviders([gem({ model: 'gemini-2.5-pro', thinkingLevel: 'minimal' })]);
    migrateRetiredGeminiModels();
    const [p] = getCustomProviders();
    expect(p.model).toBe('gemini-3.8-flash');
    expect(p.thinkingLevel).toBeUndefined();
  });

  it('moves gemini-2.5-flash to gemini-3.5-flash-lite and keeps a level it accepts', () => {
    saveCustomProviders([gem({ model: 'gemini-2.5-flash', thinkingLevel: 'minimal' })]);
    migrateRetiredGeminiModels();
    const [p] = getCustomProviders();
    expect(p.model).toBe('gemini-3.5-flash-lite');
    expect(p.thinkingLevel).toBe('minimal');
  });

  it('clears xhigh on both targets (the docs list it only for the Gemini 4 models)', () => {
    for (const model of ['gemini-2.5-pro', 'gemini-2.5-flash']) {
      expect(moveOffRetiredGeminiModel(gem({ model, thinkingLevel: 'xhigh' })).thinkingLevel).toBeUndefined();
    }
  });

  it('keeps low/medium/high when moving 2.5-pro', () => {
    saveCustomProviders([gem({ model: 'gemini-2.5-pro', thinkingLevel: 'high' })]);
    migrateRetiredGeminiModels();
    expect(getCustomProviders()[0].thinkingLevel).toBe('high');
  });

  it('handles the models/ prefix, spaces and case', () => {
    saveCustomProviders([gem({ model: ' models/Gemini-2.5-Flash ' })]);
    migrateRetiredGeminiModels();
    expect(getCustomProviders()[0].model).toBe('gemini-3.5-flash-lite');
  });

  it('leaves flash-lite 2.5, other models, auto, and non-Gemini providers alone', () => {
    const list = [
      gem({ id: 'a', model: 'gemini-2.5-flash-lite' }),
      gem({ id: 'b', model: 'gemini-3.1-flash-lite', thinkingLevel: 'minimal' }),
      gem({ id: 'c' }),
      { id: 'd', name: 'Other', type: 'openai', model: 'gemini-2.5-pro' } as TranslationProviderConfig,
    ];
    saveCustomProviders(list);
    const before = localStorage.getItem('custom_translation_providers_v1');
    migrateRetiredGeminiModels();
    expect(getCustomProviders().map((p) => p.model)).toEqual([
      'gemini-2.5-flash-lite',
      'gemini-3.1-flash-lite',
      undefined,
      'gemini-2.5-pro',
    ]);
    expect(localStorage.getItem('custom_translation_providers_v1')).toBe(before);
  });

  it('is safe to run twice and with no providers', () => {
    migrateRetiredGeminiModels();
    saveCustomProviders([gem({ model: 'gemini-2.5-pro' })]);
    migrateRetiredGeminiModels();
    migrateRetiredGeminiModels();
    expect(getCustomProviders()[0].model).toBe('gemini-3.8-flash');
  });
});

describe('migrateRetiredGeminiModels before storage is ready', () => {
  it('writes nothing', async () => {
    vi.resetModules();
    localStorage.clear();
    const core = await import('./translatorCore');
    localStorage.setItem(
      'custom_translation_providers_v1',
      JSON.stringify([{ id: 'g1', name: 'Gemini', type: 'gemini', model: 'gemini-2.5-pro' }])
    );
    const before = localStorage.getItem('custom_translation_providers_v1');
    core.migrateRetiredGeminiModels();
    expect(localStorage.getItem('custom_translation_providers_v1')).toBe(before);
  });
});
