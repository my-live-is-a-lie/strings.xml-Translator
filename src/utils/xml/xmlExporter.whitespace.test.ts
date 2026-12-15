// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { encodeAndroidXmlString, generateAndroidXml, defaultExportOptions } from './xmlExporter';
import { parseAndroidXml } from '../xmlParser';
import { backupXml } from './backup';
import { xmlForLanguage } from '../language/multiLang';
import { toEditorText, toStoredItem, toStoredText } from '../newlines';
import type { ResourceItem, SingleStringItem, TranslationProject } from '../../types';

const item = (target: string, source = 'Source text'): SingleStringItem => ({
  id: 's1',
  name: 'sample',
  type: 'string',
  order: 0,
  source,
  target,
  status: 'translated',
});

const rawFile = (inner: string) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    ${inner}\n</resources>\n`;

/** The two export paths: rebuilt from the items, and in place inside the original file. */
const exportBoth = (target: string, source: string, rawInner = `<string name="sample">${source}</string>`) => {
  const items = [item(target, source)];
  const project = {
    rawSourceXml: rawFile(rawInner),
    indentStyle: '    ',
    itemIndentStyle: '        ',
    items,
  };
  return {
    rebuilt: generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: false }),
    inPlace: generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: false }, project),
  };
};

const exportedValue = (xml: string): string | null =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('string')?.textContent ?? null;

// [what the case is about, the translation, the source, what the exporter writes]
const ENCODED: [string, string, string, string][] = [
  ['a line break the source does not have', 'line one\nline two', 'line one line two', 'line one\\nline two'],
  ['a windows line break', 'one\r\ntwo', 'one two', 'one\\ntwo'],
  ['two added line breaks', 'a\nb\nc', 'abc', 'a\\nb\\nc'],
  ['a line break written by hand already', 'a\\nb', 'a b', 'a\\nb'],
  ['a hand-written escape and a real break', 'a\\nb\nc', 'a b c', 'a\\nb\\nc'],
  ['a real tab', 'a\tb', 'a b', 'a\\tb'],
  ['a hand-written tab escape', 'a\\tb', 'a b', 'a\\tb'],
  ['a leading space', ' padded', 'padded', '" padded"'],
  ['a trailing space', 'padded ', 'padded', '"padded "'],
  ['two spaces inside', 'two  spaces', 'two spaces', '"two  spaces"'],
  ['a leading space and a line break', ' padded\nnext', 'padded next', '" padded\\nnext"'],
  ['a quote inside a value that needs quotes', ' a "b" ', 'a b', '" a \\"b\\" "'],
];

// [what the case is about, the translation, the source, what the exporter writes]
const UNTOUCHED: [string, string, string, string][] = [
  ['ordinary text', 'plain text', 'Source text', 'plain text'],
  ['an edge space the source has too', ' padded ', ' padded ', ' padded '],
  ['a double space the source has too', 'two  spaces', 'two  spaces', 'two  spaces'],
  ['a line break the source has too', 'one\ntwo', 'one\ntwo', 'one\ntwo'],
  ['a value the author quoted', '" padded "', 'padded', '" padded "'],
  ['a translation that looks like a reference', '@string/other', 'other', '\\@string/other'],
  ['the @null directive with a space', '@null ', 'nothing', '@null '],
];

describe('whitespace aapt2 would lose, written the way it keeps it', () => {
  it.each(ENCODED)('encodes %s', (_label, target, source, expected) => {
    expect(encodeAndroidXmlString(target, false, source)).toBe(expected);
  });

  it.each(UNTOUCHED)('leaves %s alone', (_label, target, source, expected) => {
    expect(encodeAndroidXmlString(target, false, source)).toBe(expected);
  });

  it('only writes the line breaks the source does not have', () => {
    // A pretty-printed block whose translation gained one more line: the source's own layout stays as it is,
    // and only the added break becomes the escape aapt2 stores as a break.
    const source = 'a\nb';
    expect(encodeAndroidXmlString('a\nb\nc', false, source)).toBe('a\nb\\nc');
    expect(encodeAndroidXmlString('a\nb\nc\nd', false, source)).toBe('a\nb\\nc\\nd');
  });

  it('does the same in both export paths', () => {
    const { rebuilt, inPlace } = exportBoth('line one\nline two', 'line one line two');
    expect(exportedValue(rebuilt)).toBe('line one\\nline two');
    expect(exportedValue(inPlace)).toBe('line one\\nline two');
  });

  it('quotes edge and repeated spaces in both export paths', () => {
    for (const target of [' padded', 'padded ', 'two  spaces']) {
      const { rebuilt, inPlace } = exportBoth(target, 'padded');
      expect(exportedValue(rebuilt)).toBe(`"${target}"`);
      expect(exportedValue(inPlace)).toBe(`"${target}"`);
    }
  });

  it('leaves an ordinary value alone, in both export paths', () => {
    const { rebuilt, inPlace } = exportBoth('plain text', 'Source text');
    expect(exportedValue(rebuilt)).toBe('plain text');
    expect(exportedValue(inPlace)).toBe('plain text');
  });

  it('reaches the multi-language file and the saved copy too', () => {
    const items = [item('line one\nline two', 'line one line two')];
    const project = {
      rawSourceXml: rawFile('<string name="sample">line one line two</string>'),
      indentStyle: '    ',
      itemIndentStyle: '        ',
      items,
      sourceLang: 'en',
      targetLang: 'ar',
    } as TranslationProject;
    expect(exportedValue(xmlForLanguage(project, items, 'ar'))).toBe('line one\\nline two');
    expect(exportedValue(backupXml(project))).toBe('line one\\nline two');
  });
});

describe('a layout the source already has is written back exactly', () => {
  const icu = `<string name="notification_count">\\n        {count, plural,\\n            =0 {No notifications}\\n            one {# notification}\\n            other {# notifications}\\n        }\\n    </string>`;
  const source = '\n        {count, plural,\n            =0 {No notifications}\n            one {# notification}\n            other {# notifications}\n        }\n    ';
  const translated = '\n        {count, plural,\n            =0 {لا توجد إشعارات}\n            one {# إشعار}\n            other {# إشعارات}\n        }\n    ';

  it('a translated ICU block that keeps the source layout exports the file unchanged', () => {
    const { inPlace } = exportBoth(toStoredText(translated), source, icu);
    expect(inPlace).toBe(rawFile(icu));
  });

  it('a translation that changed one word and no line exports the file unchanged', () => {
    const plain = '<string name="title">Send the file</string>';
    const { inPlace } = exportBoth('أرسل الملف', 'Send the file', plain);
    expect(inPlace).toBe(rawFile(plain));
  });

  it('an import exported without an edit gives the file back byte for byte', () => {
    const file = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="plain">One line</string>
    <string name="multi">First line
Second line</string>
    <string name="spaced">  padded  </string>
</resources>
`;
    const parsed = parseAndroidXml(file);
    const items = parsed.items.map((it): ResourceItem =>
      it.type === 'string' ? { ...it, target: toStoredText(toEditorText(it.source)), status: 'translated' } : it
    );
    const out = generateAndroidXml(items, defaultExportOptions, {
      rawSourceXml: file,
      resourcesAttributes: parsed.resourcesAttributes,
      indentStyle: parsed.indentStyle,
      itemIndentStyle: parsed.itemIndentStyle,
      items,
    });
    expect(out).toBe(file);
  });
});

describe('a break the editor already stores as an escape', () => {
  it('stays one escape: a typed or pasted break is stored as \\n and never doubles', () => {
    // What the editor does with a paste or a typed Enter: the draft holds real breaks, the save writes them
    // as the escape, and the export must leave that escape alone.
    const pasted = 'first line\nsecond line';
    const stored = toStoredItem({ ...item(''), target: pasted }).type === 'string'
      ? (toStoredItem({ ...item(''), target: pasted }) as SingleStringItem).target
      : '';
    expect(stored).toBe('first line\\nsecond line');
    expect(encodeAndroidXmlString(stored, false, 'first line second line')).toBe('first line\\nsecond line');
    expect(encodeAndroidXmlString('first line\\nsecond line', false, 'first line second line')).toBe('first line\\nsecond line');
  });
});
