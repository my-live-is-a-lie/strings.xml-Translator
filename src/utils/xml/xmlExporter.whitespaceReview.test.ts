// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { encodeAndroidXmlString, generateAndroidXml, defaultExportOptions } from './xmlExporter';
import { decodeAndroidXmlString, parseAndroidXml } from '../xmlParser';
import { toEditorText, toStoredText } from '../newlines';
import type { SingleStringItem } from '../../types';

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
const exportBoth = (target: string, source: string) => {
  const items = [item(target, source)];
  return {
    rebuilt: generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: false }),
    inPlace: generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: false }, {
      rawSourceXml: rawFile(`<string name="sample">${source}</string>`),
      indentStyle: '    ',
      itemIndentStyle: '        ',
      items,
    }),
  };
};

const parses = (xml: string): boolean =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror') === null;
const rawInner = (xml: string): string =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('string')?.innerHTML ?? '';

describe('quoting a value with markup', () => {
  it.each([
    ['a link', ' <a href="https://x.y">here</a>'],
    ['a font tag', ' <font color="#fff">bold</font>'],
  ])('leaves the quotes of %s alone and keeps the file valid', (_label, target) => {
    const { rebuilt, inPlace } = exportBoth(target, 'here');
    for (const out of [rebuilt, inPlace]) {
      expect(parses(out)).toBe(true);
      // The value is quoted for its leading space, and the tag's own quotes are still quotes.
      expect(rawInner(out)).toBe(`"${target}"`);
    }
  });

  it('still escapes a quote that is text and not markup', () => {
    const { rebuilt } = exportBoth(' say "hi" ', 'say hi');
    expect(rawInner(rebuilt)).toBe('" say \\"hi\\" "');
    expect(parses(rebuilt)).toBe(true);
  });
});

describe('a break is matched by where it sits, not by counting from the top', () => {
  it('keeps the blank lines the source has and escapes only the added break', () => {
    // Source: a blank line, the text, a blank line. Target: the same, with one of the words moved to its own line.
    expect(encodeAndroidXmlString('\none\ntwo\n', false, '\none two\n')).toBe('\none\\ntwo\n');
  });

  it('escapes an added break before a formatting line', () => {
    expect(encodeAndroidXmlString('\nfirst\nsecond\n', false, '\nfirst\n')).toBe('\nfirst\\nsecond\n');
  });
});

describe('a formatted block that has to be quoted', () => {
  it('flattens the layout inside the quotes instead of keeping it', () => {
    const source = '\n        {count, plural,\n            other {# notifications}\n        }\n    ';
    // The translator's own double space is what needs the quotes.
    const target = '\n        {count, plural,\n            other {#  notifications}\n        }\n    ';
    const out = encodeAndroidXmlString(target, false, source);
    expect(out.startsWith('"') && out.endsWith('"')).toBe(true);
    // No real break is left inside the quotes: aapt2 would keep it and the app would gain line breaks.
    expect(out).not.toMatch(/[\r\n]/);
    expect(out).toBe('"{count, plural, other {#  notifications} }"');
  });
});

describe('a double space the translator added somewhere else', () => {
  it('is protected even when the source has one of its own in another place', () => {
    expect(encodeAndroidXmlString('a b and c  d', false, 'a  b and c d')).toBe('"a b and c  d"');
  });

  it('is left alone when it is the source run itself', () => {
    expect(encodeAndroidXmlString('a  b and c d', false, 'a  b and c d')).toBe('a  b and c d');
  });
});

describe('quotes read back from a file', () => {
  it('are the file syntax, so the reader does not see them', () => {
    expect(decodeAndroidXmlString('" padded "')).toBe(' padded ');
    expect(decodeAndroidXmlString('"say \\"hi\\""')).toBe('say "hi"');
    expect(decodeAndroidXmlString('no quotes')).toBe('no quotes');
    expect(decodeAndroidXmlString('"')).toBe('"');
  });

  it('an exported value comes back as the text it protects', () => {
    const items = [item(' padded ', 'padded')];
    const parsed = parseAndroidXml(generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: false }));
    expect((parsed.items[0] as SingleStringItem).source).toBe(' padded ');
  });
});

/**
 * The three cases the review of the whitespace PR raised: a quote the file escaped, a quoted value that
 * spans two lines, and a value the file quoted inside a formatted string. Each is exported both ways, and
 * what a reader gets back is what the source gives today.
 */
const roundTripFile = (file: string) => {
  const parsed = parseAndroidXml(file);
  const items = parsed.items.map((it) => {
    if (it.type === 'string') {
      return { ...it, target: toStoredText(toEditorText(it.source)), status: 'translated' as const };
    }
    return {
      ...it,
      items: it.items.map((x) => ({ ...x, target: toStoredText(toEditorText(x.source)) })),
    } as typeof it;
  });
  const project = {
    rawSourceXml: file,
    resourcesAttributes: parsed.resourcesAttributes,
    indentStyle: parsed.indentStyle,
    itemIndentStyle: parsed.itemIndentStyle,
    items,
  };
  const options = { ...defaultExportOptions, fallbackToSource: false };
  return {
    items,
    inPlace: generateAndroidXml(items, options, project),
    rebuilt: generateAndroidXml(items, options),
  };
};

const innerOf = (xml: string, tag: string, index = 0): string => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return (index === 0 ? doc.querySelector(tag) : doc.querySelectorAll(tag)[index])?.innerHTML ?? '';
};

describe('a quote the file escaped is still a quote after export', () => {
  const file = rawFile(`<string name="sample">"say \\"hi\\""</string>`);

  it.each(['inPlace', 'rebuilt'] as const)('keeps it escaped in the %s path', (path) => {
    const out = roundTripFile(file)[path];
    expect(parses(out)).toBe(true);
    // The quotes are the value, not the file syntax: the exported text quotes the value and escapes them.
    expect(innerOf(out, 'string')).toBe('"say \\"hi\\""');
    expect(decodeAndroidXmlString(innerOf(out, 'string'))).toBe('say "hi"');
  });

  it('reads back as the text the source has', () => {
    const parsed = parseAndroidXml(roundTripFile(file).inPlace);
    expect((parsed.items[0] as SingleStringItem).source).toBe('say "hi"');
  });
});

describe('a quoted value that spans two lines keeps its break', () => {
  const arrayFile = rawFile(`<string-array name="lines">
        <item>"a
b"</item>
        <item>plain</item>
    </string-array>`);

  it.each(['inPlace', 'rebuilt'] as const)('in an array, on the %s path', (path) => {
    const out = roundTripFile(arrayFile)[path];
    expect(parses(out)).toBe(true);
    expect(innerOf(out, 'item')).toBe('"a\nb"');
    expect(decodeAndroidXmlString(innerOf(out, 'item'))).toBe('a\nb');
  });

  it('in a plural, on the in-place path', () => {
    const pluralFile = rawFile(`<plurals name="lines">
        <item quantity="one">"a
b"</item>
        <item quantity="other">plain</item>
    </plurals>`);
    const out = roundTripFile(pluralFile).inPlace;
    expect(innerOf(out, 'item')).toBe('"a\nb"');
    expect(decodeAndroidXmlString(innerOf(out, 'item'))).toBe('a\nb');
  });
});

describe('a value the file quoted inside a formatted string', () => {
  const inner = '<b>bold</b>\n        "abc"\n    ';
  const file = rawFile(`<string name="sample">${inner}</string>`);

  it.each(['inPlace', 'rebuilt'] as const)('is written as the file has it, with no space added (%s)', (path) => {
    const out = roundTripFile(file)[path];
    expect(parses(out)).toBe(true);
    // Byte for byte the source's own inner text: the trailing layout is not content, and the quotes stay the
    // file's syntax instead of turning into visible quotes.
    expect(innerOf(out, 'string')).toBe(inner);
  });
});
