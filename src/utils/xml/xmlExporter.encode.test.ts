// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { encodeAndroidXmlString, generateAndroidXml, defaultExportOptions } from './xmlExporter';
import type { SingleStringItem } from '../../types';

const item = (target: string): SingleStringItem => ({
  id: 's1',
  name: 'sample',
  type: 'string',
  order: 0,
  source: 'Source text',
  target,
  status: 'translated',
});

/** The exported file for one translation, so the assertion is on the file Android would read. */
const exportOne = (target: string): string =>
  generateAndroidXml([item(target)], { ...defaultExportOptions, fallbackToSource: false });

const parses = (xml: string): boolean =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror') === null;

// [what the case is about, the translation, what the exporter writes]
const ESCAPED: [string, string, string][] = [
  ['a bare resource tag', '<string>', '&lt;string&gt;'],
  ['a resource tag inside a sentence', 'use <item> here', 'use &lt;item&gt; here'],
  ['a closing resource tag', '</string>', '&lt;/string&gt;'],
  ['a closing HTML tag with no opening tag', '</b>', '&lt;/b&gt;'],
  ['a repeated closing tag', '</b></b>', '&lt;/b&gt;&lt;/b&gt;'],
  ['an opening tag with no closing tag', '<b>x', '&lt;b&gt;x'],
  ['mismatched nesting', '<b><i>x</b></i>', '&lt;b><i>x&lt;/b></i>'],
  ['a pair whose cases differ', '<B>x</b>', '&lt;B&gt;x&lt;/b&gt;'],
  ['an unquoted attribute', '<a href=x>link</a>', '&lt;a href=x&gt;link&lt;/a&gt;'],
  ['a closing tag with attributes', '</b foo>', '&lt;/b foo&gt;'],
  ['a closing tag with a quoted attribute', '<b>x</b foo="x">', '&lt;b&gt;x&lt;/b foo="x"&gt;'],
  ['a closing tag with a slash', '</b/>', '&lt;/b/&gt;'],
  ['a > inside a quoted attribute, left unclosed', '<a title="a>b">', '&lt;a title="a&gt;b"&gt;'],
  ['a non-breaking space inside a tag', '<b\u00A0>x</b>', '&lt;b\u00A0&gt;x&lt;/b&gt;'],
  ['an xliff placeholder tag', '<xliff:g id="count">%1$s</xliff:g>', '&lt;xliff:g id="count"&gt;%1$s&lt;/xliff:g&gt;'],
  ['a stray > without HTML tags', 'a > b', 'a &gt; b'],
  ['a ]]> next to an inline tag', '<b>x</b> a ]]> b', '<b>x</b> a ]]&gt; b'],
  ['an invalid numeric reference', '&#0;', '&amp;#0;'],
  ['a numeric reference above the range', '&#x110000;', '&amp;#x110000;'],
];

const KEPT: [string, string, string][] = [
  ['an inline HTML pair', '<b>bold</b>', '<b>bold</b>'],
  ['an inline tag with attributes', '<a href="https://example.test">link</a>', '<a href="https://example.test">link</a>'],
  ['an attribute value ending in a slash', '<a href="https://example.test/">link</a>', '<a href="https://example.test/">link</a>'],
  ['an uppercase inline pair', '<B>up</B>', '<B>up</B>'],
  ['a self-closing inline tag', '<b/>', '<b/>'],
  ['a closing tag with a trailing space', '<b>x</b >', '<b>x</b >'],
  ['a raw > next to an inline tag', '<b>x</b> and 5 > 4', '<b>x</b> and 5 > 4'],
  ['a pair split by a CDATA section', '<b>a <![CDATA[raw & <x>]]> b</b>', '<b>a <![CDATA[raw & <x>]]> b</b>'],
  ['the CDATA stand-in character in the text', 'x \uE0001\uE001 y', 'x \uE0001\uE001 y'],
  ['a valid numeric reference', '&#160;', '&#160;'],
  ['an emoji written as a surrogate pair', '\u{1F600} emoji', '\u{1F600} emoji'],
];

const CLEANED: [string, string, string][] = [
  ['a control character', 'a\u0001b', 'ab'],
  ['a control character inside CDATA', '<![CDATA[a\u0000b]]>', '<![CDATA[ab]]>'],
  ['a lone low surrogate', 'a\uDC00b', 'ab'],
  ['a lone high surrogate', 'a\uD800b', 'ab'],
  ['a U+FFFE character', 'a\uFFFEb', 'ab'],
  ['a U+FFFF character', 'a\uFFFFb', 'ab'],
];

describe('escaping of angle brackets in a translation', () => {
  it.each(ESCAPED)('escapes %s', (_label, input, expected) => {
    expect(encodeAndroidXmlString(input)).toBe(expected);
  });

  it.each(KEPT)('keeps %s', (_label, input, expected) => {
    expect(encodeAndroidXmlString(input)).toBe(expected);
  });

  it.each(CLEANED)('drops %s', (_label, input, expected) => {
    expect(encodeAndroidXmlString(input)).toBe(expected);
  });

  it.each([...ESCAPED, ...KEPT, ...CLEANED])('the exported file for %s parses', (_label, input) => {
    const out = exportOne(input);
    expect(parses(out), `${JSON.stringify(input)} exported as ${JSON.stringify(out)}`).toBe(true);
  });
});
