// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { encodeAndroidXmlString, generateAndroidXml, defaultExportOptions } from './xmlExporter';
import { parseAndroidXml } from '../xmlParser';
import { toEditorText, toStoredText } from '../newlines';
import type { ResourceItem, SingleStringItem } from '../../types';

const bs = String.fromCharCode(92);

const file = (inner: string, attrs = '') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<resources${attrs}>\n    ${inner}\n</resources>\n`;

/** Both export paths for one file: written back in place, and rebuilt from the items. */
const exportBoth = (source: string, target?: string, attrs = '') => {
  const text = file(source, attrs);
  const parsed = parseAndroidXml(text);
  const items = parsed.items.map((item): ResourceItem =>
    item.type === 'string'
      ? { ...item, target: target ?? toStoredText(toEditorText(item.source)), status: 'translated' }
      : item
  );
  const project = {
    rawSourceXml: text,
    resourcesAttributes: parsed.resourcesAttributes,
    indentStyle: parsed.indentStyle,
    itemIndentStyle: parsed.itemIndentStyle,
    items,
  };
  const rebuiltXml = generateAndroidXml(items, defaultExportOptions);
  return {
    inPlace: generateAndroidXml(items, defaultExportOptions, project),
    rebuilt: rebuiltXml,
    rebuiltRoot: rebuiltXml.split('\n')[1],
  };
};

const innerOf = (xml: string, tag = 'string'): string =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector(tag)?.innerHTML ?? '';

/** The text between the string's own tags, as the file carries it. */
const rawStringInner = (xml: string): string => xml.match(/<string [^>]*>([\s\S]*?)<\/string>/)?.[1] ?? '';

const parses = (xml: string): boolean =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror') === null;

describe('an xliff placeholder stays a tag the build replaces', () => {
  const attrs = ' xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2"';
  const source = `<string name="s"><xliff:g id="count">%1$d</xliff:g> files</string>`;

  it.each(['inPlace', 'rebuilt'] as const)('in the %s path', (path) => {
    const out = exportBoth(source, `<xliff:g id="count">%1$d</xliff:g> ملفات`, attrs)[path];
    expect(parses(out)).toBe(true);
    // The tag is markup, not text: the app gets the number where the placeholder is.
    expect(rawStringInner(out)).toBe('<xliff:g id="count">%1$d</xliff:g> ملفات');
  });

  it('declares the namespace it needs on the rebuilt file', () => {
    const { rebuiltRoot } = exportBoth(source, `<xliff:g id="count">%1$d</xliff:g> ملفات`, attrs);
    expect(rebuiltRoot).toContain('xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2"');
  });

  it('leaves a file that does not use it without the namespace', () => {
    expect(exportBoth(`<string name="s">plain</string>`, 'نص').rebuiltRoot).toBe('<resources>');
  });
});

describe('a quote the translator wrote is escaped, so the app shows it', () => {
  it('when the source has no quote of its own', () => {
    const out = exportBoth(`<string name="s">Hello %d</string>`, `قل "مرحبا" %d`).inPlace;
    expect(innerOf(out)).toBe(`قل ${bs}"مرحبا${bs}" %d`);
  });

  it('and stays escaped in the rebuilt path', () => {
    const out = exportBoth(`<string name="s">Hello %d</string>`, `قل "مرحبا" %d`).rebuilt;
    expect(innerOf(out)).toBe(`قل ${bs}"مرحبا${bs}" %d`);
  });

  it('while a source that keeps its own delimiters keeps that style', () => {
    // The file wrote `"abc"` inside a formatted line, so the value is written back as the file has it.
    const source = `<string name="s"><b>bold</b>\n        "abc"\n    </string>`;
    const out = exportBoth(source).inPlace;
    expect(innerOf(out)).toBe('<b>bold</b>\n        "abc"\n    ');
  });

  it('even when the source carries a tag with quoted attributes', () => {
    const out = exportBoth(`<string name="s"><a href="u">Say hi</a></string>`, `قل "مرحبا"`).inPlace;
    expect(innerOf(out)).toBe(`قل ${bs}"مرحبا${bs}"`);
  });

  it('even when the source carries an xliff placeholder', () => {
    const attrs = ' xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2"';
    const source = `<string name="s"><xliff:g id="count">%1$d</xliff:g> files</string>`;
    const out = exportBoth(source, `<xliff:g id="count">%1$d</xliff:g> قل "مرحبا"`, attrs).inPlace;
    expect(rawStringInner(out)).toBe(`<xliff:g id="count">%1$d</xliff:g> قل ${bs}"مرحبا${bs}"`);
  });

  it('and an old project that stored the escape keeps it', () => {
    const out = exportBoth(`<string name="s">say "hi"</string>`, `say ${bs}"hi${bs}"`).inPlace;
    expect(innerOf(out)).toBe(`say ${bs}"hi${bs}"`);
  });
});

describe('a line the translator adds in plain formatted text', () => {
  const source = `<string name="s"><b>x</b> and\n        more</string>`;

  it('is the one that becomes a break, even above the source’s own line', () => {
    const out = exportBoth(source, `<b>x</b> and\n        again\n        more`).inPlace;
    // The translator's break is the escape; the source's own break stays the file's layout.
    expect(innerOf(out)).toBe(`<b>x</b> and${bs}n        again\n        more`);
  });

  it('is the one that becomes a break when it comes after it', () => {
    const out = exportBoth(source, `<b>x</b> and\n        more\n        again`).inPlace;
    expect(innerOf(out)).toBe(`<b>x</b> and\n        more${bs}n        again`);
  });

  it('leaves a translation that matches the source byte for byte', () => {
    const out = exportBoth(source).inPlace;
    expect(innerOf(out)).toBe('<b>x</b> and\n        more');
  });
});

describe('a backslash at the end of the value', () => {
  it('is closed so aapt2 keeps it', () => {
    expect(innerOf(exportBoth(`<string name="s">path c:${bs}</string>`).inPlace)).toBe(`path c:${bs}${bs}`);
  });

  it('is closed for a translation too', () => {
    expect(innerOf(exportBoth(`<string name="s">path</string>`, `c:${bs}`).inPlace)).toBe(`c:${bs}${bs}`);
  });

  it('leaves an already escaped backslash alone', () => {
    expect(encodeAndroidXmlString(`c:${bs}${bs}`, false, 'path')).toBe(`c:${bs}${bs}`);
  });
});

describe('a run of spaces that opens a line', () => {
  it('is kept by quoting the value as a whole, with the layout break as the space it stands for', () => {
    const out = exportBoth(`<string name="s">a\nb</string>`, `a\n  b`).inPlace;
    expect(innerOf(out)).toBe('"a   b"');
  });

  it('reads back the same after an import and a second export', () => {
    // The reader decodes a value quoted as a whole, so a second export must produce the same file.
    const first = exportBoth(`<string name="s">a\nb</string>`, `a\n  b`).inPlace;
    const again = parseAndroidXml(first).items[0] as SingleStringItem;
    const second = generateAndroidXml(
      [{ ...again, target: again.source, status: 'translated' as const }],
      defaultExportOptions
    );
    expect(rawStringInner(second)).toBe('"a   b"');
    expect(innerOf(first)).toBe(rawStringInner(second));
  });

  it('keeps a break the translator stored as an escape, with the run after it', () => {
    const out = exportBoth(`<string name="s">a b</string>`, `a${bs}n   b`).inPlace;
    expect(innerOf(out)).toBe(`"a${bs}n   b"`);
  });

  it('is left as the block’s layout when the source is indented too', () => {
    const source = '\n        {count, plural,\n            one {# notification}\n            other {# notifications}\n        }\n    ';
    const target =
      '\n        {count, plural,\n            zero {لا إشعارات}\n            one {إشعار واحد}\n            two {إشعاران}\n            few {# إشعارات}\n            many {# إشعاراً}\n            other {# إشعار}\n        }\n    ';
    expect(encodeAndroidXmlString(target, false, source)).toBe(target);
  });
});

describe('the source of a parsed file', () => {
  it('is read once, so an exported value comes back as the text it protects', () => {
    const parsed = parseAndroidXml(exportBoth(`<string name="s">Hello %d</string>`, `قل "مرحبا" %d`).inPlace);
    expect((parsed.items[0] as SingleStringItem).source).toBe(`قل ${bs}"مرحبا${bs}" %d`);
  });
});
