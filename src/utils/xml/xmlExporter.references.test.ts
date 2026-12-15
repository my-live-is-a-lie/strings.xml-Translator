// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { encodeAndroidXmlString, generateAndroidXml, defaultExportOptions } from './xmlExporter';
import type { ResourceItem, SingleStringItem } from '../../types';

const item = (target: string, source = 'Source text'): SingleStringItem => ({
  id: 's1',
  name: 'sample',
  type: 'string',
  order: 0,
  source,
  target,
  status: 'translated',
});

const exportOne = (target: string): string =>
  generateAndroidXml([item(target)], { ...defaultExportOptions, fallbackToSource: false });

const parses = (xml: string): boolean =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror') === null;

/**
 * What the app receives for a value. aapt2 drops the quotes of a quoted value and keeps the whitespace inside,
 * turns the escapes it understands back into their characters, drops the backslash that keeps a leading @ or ?
 * literal, and trims the edges of a value that is not quoted.
 */
const shownByAndroid = (value: string): string => {
  const quoted = /^"(?:[^"\\]|\\.)*"$/.test(value);
  const text = quoted ? value.slice(1, -1) : value.trim();
  return text
    .replace(/\\([nt])/g, (_all, letter: string) => (letter === 'n' ? '\n' : '\t'))
    .replace(/\\([@?"'\\])/g, '$1');
};

/** The value of the exported <string>, as the file holds it. */
const exportedValue = (xml: string): string | null =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('string')?.textContent ?? null;

// [what the case is about, the translation, what the exporter writes, what the reader sees]
const ESCAPED: [string, string, string, string][] = [
  ['an at sign at the start', '@someone', '\\@someone', '@someone'],
  ['a question mark at the start', '?question', '\\?question', '?question'],
  ['a bare at sign', '@', '\\@', '@'],
  ['a bare question mark', '?', '\\?', '?'],
  ['a resource alias', '@string/other', '\\@string/other', '@string/other'],
  ['a theme attribute', '?attr/colorPrimary', '\\?attr/colorPrimary', '?attr/colorPrimary'],
  ['an at sign in a sentence', '@username wrote this', '\\@username wrote this', '@username wrote this'],
  ['an at sign after a leading space', ' @leading', '" \\@leading"', ' @leading'],
  ['an at sign after a leading tab', '\t@tab', '\\t\\@tab', '\t@tab'],
  ['an at sign after a leading newline', '\n@nl', '\\n\\@nl', '\n@nl'],
  ['a question mark after leading spaces', '   ?q', '"   \\?q"', '   ?q'],
  ['an upper-case directive name', '@NULL', '\\@NULL', '@NULL'],
];

const KEPT: [string, string, string][] = [
  ['an at sign mid-sentence', 'mail me @ work', 'mail me @ work'],
  ['a question mark mid-sentence', 'why? because', 'why? because'],
  ['an already escaped at sign', '\\@done', '\\@done'],
  ['the @null directive', '@null', '@null'],
  ['the @empty directive', '@empty', '@empty'],
  ['the @null directive with a trailing space', '@null ', '@null '],
  ['the @null directive with a leading space', ' @null', ' @null'],
  ['an at sign inside CDATA', '<![CDATA[@x]]>', '<![CDATA[@x]]>'],
];

describe('a translation that starts with @ or ?', () => {
  it.each(ESCAPED)('escapes %s', (_label, input, expected) => {
    expect(encodeAndroidXmlString(input)).toBe(expected);
  });

  it.each(KEPT)('leaves %s alone', (_label, input, expected) => {
    expect(encodeAndroidXmlString(input)).toBe(expected);
  });

  it('trims the whitespace the way aapt2 does, so the escape has to sit after it', () => {
    // The model trims, which is why " @x" would reach the parser as "@x" without the escape.
    expect(shownByAndroid(' @x')).toBe('@x');
    expect(shownByAndroid(' \\@x')).toBe('@x');
    expect(shownByAndroid('@null ')).toBe('@null');
  });

  it.each(ESCAPED)('keeps %s as the text the reader sees', (_label, input, _expected, shown) => {
    expect(shownByAndroid(encodeAndroidXmlString(input))).toBe(shown);
  });

  it.each([...ESCAPED, ...KEPT].map(([label, input]) => [label, input] as [string, string]))('the exported file for %s parses', (_label, input) => {
    const out = exportOne(input);
    expect(parses(out), `${JSON.stringify(input)} exported as ${JSON.stringify(out)}`).toBe(true);
  });

  it.each(ESCAPED)('the exported file for %s still reads as the same text', (_label, input, _expected, shown) => {
    const value = exportedValue(exportOne(input));
    expect(value).not.toBeNull();
    expect(shownByAndroid(value as string)).toBe(shown);
  });

  it('escapes an at sign that only becomes the first character after an invalid one is dropped', () => {
    // The control character is dropped first, so the @ ends up at the start of the value.
    expect(encodeAndroidXmlString('\u0000@x')).toBe('\\@x');
    const out = exportOne('\u0000@x');
    expect(parses(out)).toBe(true);
    expect(shownByAndroid(exportedValue(out) as string)).toBe('@x');
  });

  it('leaves a source that is a reference untouched when it is used as the fallback', () => {
    // A parsed source keeps its raw inner text, which is what the fallback writes back verbatim.
    const items: ResourceItem[] = [{ ...item('', '@string/other'), rawSourceInner: '@string/other', status: 'untranslated' }];
    const out = generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: true });
    expect(exportedValue(out)).toBe('@string/other');
  });
});

// A source value that is a reference is what the app reads today, so the export writes it back as it is -
// whether it is copied from the original file or rebuilt when no raw file is stored. Only a translation
// becomes literal text.
describe('a reference in the source stays a reference', () => {
  const rawFile = (inner: string) =>
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    ${inner}\n</resources>\n`;
  const project = (items: ResourceItem[], inner: string) => ({
    rawSourceXml: rawFile(inner),
    indentStyle: '    ',
    itemIndentStyle: '        ',
    items,
  });
  const withFallback = { ...defaultExportOptions, fallbackToSource: true };

  it('keeps a string reference, rebuilt without the raw file', () => {
    const items: ResourceItem[] = [{ ...item('', '@string/other'), status: 'untranslated' }];
    expect(exportedValue(generateAndroidXml(items, withFallback))).toBe('@string/other');
  });

  it('keeps a theme attribute reference, rebuilt without the raw file', () => {
    const items: ResourceItem[] = [{ ...item('', '?attr/colorPrimary'), status: 'untranslated' }];
    expect(exportedValue(generateAndroidXml(items, withFallback))).toBe('?attr/colorPrimary');
  });

  it('keeps plural references, rebuilt without the raw file', () => {
    const items: ResourceItem[] = [
      {
        id: 'p1',
        name: 'plur',
        type: 'plural',
        order: 0,
        status: 'untranslated',
        items: [
          { quantity: 'one', source: '@string/one', target: '' },
          { quantity: 'other', source: '?attr/x', target: '' },
        ],
      },
    ];
    const out = generateAndroidXml(items, withFallback);
    const doc = new DOMParser().parseFromString(out, 'application/xml');
    const values = [...doc.querySelectorAll('plurals item')].map((el) => el.textContent);
    expect(values).toEqual(['@string/one', '?attr/x']);
  });

  it('keeps an array reference, rebuilt without the raw file', () => {
    const items: ResourceItem[] = [
      {
        id: 'a1',
        name: 'arr',
        type: 'array',
        order: 0,
        status: 'untranslated',
        items: [{ index: 0, source: '@string/one', target: '' }],
      },
    ];
    const out = generateAndroidXml(items, withFallback);
    const doc = new DOMParser().parseFromString(out, 'application/xml');
    expect([...doc.querySelectorAll('string-array item')].map((el) => el.textContent)).toEqual(['@string/one']);
  });

  it('still escapes a translation that starts with @, in both export paths', () => {
    const items: ResourceItem[] = [{ ...item('@someone'), status: 'translated' }];
    const rebuilt = exportedValue(generateAndroidXml(items, withFallback));
    const inPlace = exportedValue(
      generateAndroidXml(items, withFallback, project(items, '<string name="sample">Source text</string>'))
    );
    expect(rebuilt).toBe('\\@someone');
    expect(inPlace).toBe('\\@someone');
  });

  it('still escapes a translation that starts with ?, rebuilt without the raw file', () => {
    const items: ResourceItem[] = [{ ...item('?question'), status: 'translated' }];
    expect(exportedValue(generateAndroidXml(items, withFallback))).toBe('\\?question');
  });

  it('leaves the @null and @empty directives alone in a translation', () => {
    for (const directive of ['@null', '@empty']) {
      const items: ResourceItem[] = [{ ...item(directive), status: 'translated' }];
      expect(exportedValue(generateAndroidXml(items, withFallback))).toBe(directive);
    }
  });

  it('leaves ordinary text alone in both export paths', () => {
    const items: ResourceItem[] = [{ ...item('mail me @ work'), status: 'translated' }];
    expect(exportedValue(generateAndroidXml(items, withFallback))).toBe('mail me @ work');
    expect(
      exportedValue(
        generateAndroidXml(items, withFallback, project(items, '<string name="sample">Source text</string>'))
      )
    ).toBe('mail me @ work');
  });
});

// A plural quantity and an array element are translations too, so the same rule reaches them - in both
// export paths, not only the one that rebuilds the file.
describe('a translation that starts with @ inside a plural or an array', () => {
  const rawFile =
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' +
    '    <plurals name="plur">\n        <item quantity="one">1 item</item>\n        <item quantity="other">%d items</item>\n    </plurals>\n' +
    '    <string-array name="arr">\n        <item>first</item>\n        <item>second</item>\n    </string-array>\n</resources>\n';
  const withFallback = { ...defaultExportOptions, fallbackToSource: true };

  const pluralItems: ResourceItem[] = [
    {
      id: 'p1',
      name: 'plur',
      type: 'plural',
      order: 0,
      status: 'translated',
      items: [
        { quantity: 'one', source: '1 item', target: '@one' },
        { quantity: 'other', source: '%d items', target: '?other' },
      ],
    },
  ];
  const arrayItems: ResourceItem[] = [
    {
      id: 'a1',
      name: 'arr',
      type: 'array',
      order: 1,
      status: 'translated',
      items: [
        { index: 0, source: 'first', target: '@first' },
        { index: 1, source: 'second', target: 'second' },
      ],
    },
  ];
  const project = (items: ResourceItem[]) => ({
    rawSourceXml: rawFile,
    indentStyle: '    ',
    itemIndentStyle: '        ',
    items,
  });

  const pluralValues = (out: string) =>
    [...new DOMParser().parseFromString(out, 'application/xml').querySelectorAll('plurals item')].map((el) => el.textContent);
  const arrayValues = (out: string) =>
    [...new DOMParser().parseFromString(out, 'application/xml').querySelectorAll('string-array item')].map((el) => el.textContent);

  it('escapes a plural quantity in both export paths', () => {
    const rebuilt = generateAndroidXml(pluralItems, withFallback);
    const inPlace = generateAndroidXml(pluralItems, withFallback, project(pluralItems));
    expect(pluralValues(rebuilt)).toEqual(['\\@one', '\\?other']);
    expect(pluralValues(inPlace)).toEqual(['\\@one', '\\?other']);
  });

  it('escapes an array element in both export paths', () => {
    const rebuilt = generateAndroidXml(arrayItems, withFallback);
    const inPlace = generateAndroidXml(arrayItems, withFallback, project(arrayItems));
    expect(arrayValues(rebuilt)).toEqual(['\\@first', 'second']);
    expect(arrayValues(inPlace)).toEqual(['\\@first', 'second']);
  });
});

// The apostrophe option runs before the reference escape, so a value can carry both backslashes.
describe('an apostrophe option and a leading @ together', () => {
  const escaping = { ...defaultExportOptions, fallbackToSource: true, autoEscapeApostrophes: true };
  const items: ResourceItem[] = [{ ...item("@it's"), status: 'translated' }];
  const rawFile = '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="sample">Source text</string>\n</resources>\n';

  it('escapes both, rebuilt without the raw file', () => {
    expect(encodeAndroidXmlString("@it's", true)).toBe("\\@it\\'s");
    expect(exportedValue(generateAndroidXml(items, escaping))).toBe("\\@it\\'s");
  });

  it('escapes both in the in-place export', () => {
    const out = generateAndroidXml(items, escaping, {
      rawSourceXml: rawFile,
      indentStyle: '    ',
      itemIndentStyle: '        ',
      items,
    });
    expect(exportedValue(out)).toBe("\\@it\\'s");
  });
});
