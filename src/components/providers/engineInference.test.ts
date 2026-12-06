import { describe, expect, it } from 'vitest';
import { ENGINE_OPTIONS } from '../headerOptions';
import { inferEngineFromName } from './engineInference';

describe('providers offered when adding one', () => {
  it('offers auto-detect plus the engines the app still supports', () => {
    expect(ENGINE_OPTIONS.map((o) => o.value)).toEqual([
      'auto',
      'gemini',
      'lara',
      'deepl',
      'openai',
      'libretranslate',
    ]);
  });

  it('does not point a typed name at an engine that is gone', () => {
    expect(inferEngineFromName('Yandex Cloud Translate', 'auto')).toBe('auto');
    expect(inferEngineFromName('Microsoft Azure Translator', 'auto')).toBe('auto');
    expect(inferEngineFromName('Google Cloud', 'auto')).toBe('auto');
  });

  it('still recognises the engines that are offered', () => {
    expect(inferEngineFromName('Gemini API', 'auto')).toBe('gemini');
    expect(inferEngineFromName('Lara Translate', 'auto')).toBe('lara');
    expect(inferEngineFromName('DeepL API', 'auto')).toBe('deepl');
    expect(inferEngineFromName('OpenAI API', 'auto')).toBe('openai');
    expect(inferEngineFromName('LibreTranslate', 'auto')).toBe('libretranslate');
  });

  it('keeps an engine the user picked by hand', () => {
    expect(inferEngineFromName('anything', 'deepl')).toBe('deepl');
  });
});
