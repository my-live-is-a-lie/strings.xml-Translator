// Pins the bytes of the one case the UI now describes differently: the untranslated filter with the
// fallback option off. The export has always carried the source text there, and it has to keep doing
// exactly that, byte for byte, whatever the checkbox shows.
import { describe, expect, it } from 'vitest';
import type { TranslationProject } from '../../types';
import { defaultExportOptions, generateAndroidXml } from './xmlExporter';

const project = {
  id: 'p',
  name: 'Pin',
  sourceFileName: 'strings.xml',
  sourceLang: 'en',
  targetLang: 'ar',
  targetLocaleName: 'Arabic',
  lastModified: 0,
  items: [
    {
      id: 's1',
      name: 'greeting',
      type: 'string',
      order: 0,
      status: 'untranslated',
      source: "Hello %1$s it's",
      target: '',
    },
    {
      id: 'a1',
      name: 'planets',
      type: 'array',
      order: 1,
      status: 'untranslated',
      source: '',
      target: '',
      items: [
        { index: 0, source: 'Mercury', target: '' },
        { index: 1, source: 'Venus', target: '' },
      ],
    },
  ],
} as unknown as TranslationProject;

const pinned =
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<resources>\n' +
  // The apostrophe is quoted: aapt2 refuses an unquoted one, and inside quotes the text is unchanged.
  '    <string name="greeting">"Hello %1$s it\'s"</string>\n' +
  '    <string-array name="planets">\n' +
  '        <item>Mercury</item>\n' +
  '        <item>Venus</item>\n' +
  '    </string-array>\n' +
  '</resources>';

describe('the untranslated filter with the fallback option off', () => {
  it('writes the same bytes as before', () => {
    const out = generateAndroidXml(
      project.items,
      { ...defaultExportOptions, fallbackToSource: false, onlyMatchingFilter: true },
      project
    );
    expect(out).toBe(pinned);
  });

  it('writes the same bytes whether the stored option is off or on, because the filter decides', () => {
    const off = generateAndroidXml(
      project.items,
      { ...defaultExportOptions, fallbackToSource: false, onlyMatchingFilter: true },
      project
    );
    const on = generateAndroidXml(
      project.items,
      { ...defaultExportOptions, fallbackToSource: true, onlyMatchingFilter: true },
      project
    );
    expect(off).toBe(on);
  });
});
