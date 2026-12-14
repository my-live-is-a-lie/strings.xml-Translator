// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseAndroidXml } from '../xmlParser';
import { generateAndroidXml, defaultExportOptions } from './xmlExporter';
import { xmlForLanguage } from '../language/multiLang';
import type { ResourceItem, TranslationProject } from '../../types';

// A source file with the array shapes the export has to keep intact: a partly translated list, a list of
// empty elements, and a list with no elements at all.
const xml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="title">Title</string>
    <string-array name="planets">
        <item>Mercury</item>
        <item>Venus</item>
        <item>Earth</item>
    </string-array>
    <string-array name="blanks">
        <item></item>
        <item></item>
    </string-array>
    <string-array name="none">
    </string-array>
</resources>
`;

const parsed = () => parseAndroidXml(xml);

/** The parsed source with nothing translated: the state of a language nobody has worked on. */
const parsedItems = (): ResourceItem[] => parsed().items;

const project = (items: ResourceItem[]): TranslationProject => {
  const p = parsed();
  return {
    id: 'p1',
    name: 'Array shapes',
    sourceFileName: 'strings.xml',
    sourceLang: 'en',
    targetLang: 'ar',
    targetLocaleName: 'Arabic',
    items,
    rawSourceXml: xml,
    resourcesAttributes: p.resourcesAttributes,
    indentStyle: p.indentStyle,
    itemIndentStyle: p.itemIndentStyle,
    lastModified: 0,
  };
};

/** The same project with no stored raw file: the export then rebuilds the document instead of editing it. */
const withoutRawFile = (items: ResourceItem[]): Omit<TranslationProject, 'rawSourceXml'> => {
  const copy: TranslationProject & { rawSourceXml?: string } = { ...project(items) };
  delete copy.rawSourceXml;
  return copy;
};

/** Translates one element of an array (by index) and leaves the rest untouched. */
const translateArrayElement = (items: ResourceItem[], name: string, index: number, target: string): ResourceItem[] =>
  items.map((it) =>
    it.type === 'array' && it.name === name
      ? { ...it, items: it.items.map((el, i) => (i === index ? { ...el, target } : el)), status: 'translated' as const }
      : it
  );

const blockOf = (out: string, name: string): string | null =>
  out.match(new RegExp(`<string-array name="${name}"[\\s\\S]*?</string-array>`))?.[0] ?? null;

const itemsOf = (out: string, name: string): string[] => [
  ...(blockOf(out, name) ?? '').matchAll(/<item>([\s\S]*?)<\/item>/g),
].map((m) => m[1]);

const noFallback = { ...defaultExportOptions, fallbackToSource: false };

describe('string-array export keeps the array shape', () => {
  it('keeps every element when one element is untranslated and the fallback is off', () => {
    const items = translateArrayElement(translateArrayElement(parsedItems(), 'planets', 0, 'عطارد'), 'planets', 2, 'الأرض');
    const out = generateAndroidXml(items, noFallback, project(items));
    expect(itemsOf(out, 'planets')).toEqual(['عطارد', 'Venus', 'الأرض']);
  });

  it('keeps every element when one element is untranslated and the fallback is off, rebuilt without the raw file', () => {
    const items = translateArrayElement(translateArrayElement(parsedItems(), 'planets', 0, 'عطارد'), 'planets', 2, 'الأرض');
    const out = generateAndroidXml(items, noFallback, withoutRawFile(items));
    expect(itemsOf(out, 'planets')).toEqual(['عطارد', 'Venus', 'الأرض']);
  });

  it('keeps an element that is empty in both the source and the translation', () => {
    const items = translateArrayElement(parsedItems(), 'blanks', 0, 'قيمة');
    const out = generateAndroidXml(items, noFallback, project(items));
    expect(itemsOf(out, 'blanks')).toEqual(['قيمة', '']);
  });

  it('keeps an element that is empty in both the source and the translation, rebuilt without the raw file', () => {
    const items = translateArrayElement(parsedItems(), 'blanks', 0, 'قيمة');
    const out = generateAndroidXml(items, noFallback, withoutRawFile(items));
    expect(itemsOf(out, 'blanks')).toEqual(['قيمة', '']);
  });

  it('keeps a list of empty elements that has no translation at all', () => {
    const items = parsedItems();
    const out = generateAndroidXml(items, noFallback, project(items));
    expect(itemsOf(out, 'blanks')).toEqual(['', '']);
  });

  it('keeps a list of empty elements that has no translation at all, rebuilt without the raw file', () => {
    const items = parsedItems();
    const out = generateAndroidXml(items, noFallback, withoutRawFile(items));
    expect(itemsOf(out, 'blanks')).toEqual(['', '']);
  });

  it('keeps an array that has no items', () => {
    const items = translateArrayElement(parsedItems(), 'planets', 0, 'عطارد');
    const out = generateAndroidXml(items, noFallback, project(items));
    expect(blockOf(out, 'none')).not.toBeNull();
    expect(itemsOf(out, 'none')).toHaveLength(0);
  });

  it('keeps an array that has no items, rebuilt without the raw file', () => {
    const items = translateArrayElement(parsedItems(), 'planets', 0, 'عطارد');
    const out = generateAndroidXml(items, noFallback, withoutRawFile(items));
    expect(blockOf(out, 'none')).not.toBeNull();
    expect(itemsOf(out, 'none')).toHaveLength(0);
  });

  it('omits the whole array when no element is translated and the fallback is off', () => {
    const items = parsedItems();
    const out = generateAndroidXml(items, noFallback, project(items));
    expect(blockOf(out, 'planets')).toBeNull();
  });

  it('omits the whole array when no element is translated and the fallback is off, rebuilt without the raw file', () => {
    const items = parsedItems();
    const out = generateAndroidXml(items, noFallback, withoutRawFile(items));
    expect(blockOf(out, 'planets')).toBeNull();
  });

  it('writes the source text inside the array when the fallback is on', () => {
    const items = parsedItems();
    const out = generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: true }, project(items));
    expect(itemsOf(out, 'planets')).toEqual(['Mercury', 'Venus', 'Earth']);
  });

  it('keeps the array length in a multi-language export, which never falls back', () => {
    const items = translateArrayElement(parsedItems(), 'planets', 1, 'الزهرة');
    const out = xmlForLanguage(project(items), items, 'ar');
    expect(itemsOf(out, 'planets')).toEqual(['Mercury', 'الزهرة', 'Earth']);
  });
});
