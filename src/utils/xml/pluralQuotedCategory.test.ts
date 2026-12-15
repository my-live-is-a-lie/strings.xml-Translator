// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { generateAndroidXml, defaultExportOptions } from './xmlExporter';
import { normalizePluralsForLanguage, parseAndroidXml } from '../xmlParser';
import type { PluralStringItem, ResourceItem } from '../../types';

const bs = String.fromCharCode(92);

const source = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <plurals name="files">
        <item quantity="one">"Say ${bs}"hi${bs}" %d"</item>
        <item quantity="other">"Say ${bs}"hi${bs}" %d"</item>
    </plurals>
</resources>
`;

/**
 * The flow the app runs: read the source, add the categories Arabic needs, fill every one of them with the
 * translation, then export.
 */
const exportArabic = (file: string, translation: string) => {
  const parsed = parseAndroidXml(file);
  const normalized = normalizePluralsForLanguage(parsed.items, 'ar').map(
    (item): ResourceItem =>
      item.type === 'plural'
        ? { ...item, items: item.items.map((q) => ({ ...q, target: translation })), status: 'translated' }
        : item
  );
  const out = generateAndroidXml(normalized, { ...defaultExportOptions, fallbackToSource: false });
  const quantities = (normalized[0] as PluralStringItem).items.map((q) => q.quantity);
  const doc = new DOMParser().parseFromString(out, 'application/xml');
  const inner = new Map<string, string>();
  for (const el of Array.from(doc.querySelectorAll('item'))) {
    inner.set(el.getAttribute('quantity') ?? '', el.innerHTML);
  }
  return { out, quantities, inner };
};

describe('a plural category added for Arabic keeps the source quoting', () => {
  const translation = `قل ${bs}"مرحبا${bs}" %d`;

  it('every category the source does not have carries sourceQuoted', () => {
    const { quantities, inner } = exportArabic(source, translation);
    expect(quantities).toEqual(['zero', 'one', 'two', 'few', 'many', 'other']);
    for (const qty of quantities) {
      expect(inner.get(qty)).toBe(`"قل ${bs}"مرحبا${bs}" %d"`);
    }
  });

  it('a quoted source that spans two lines keeps the break in every category', () => {
    const multiline = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <plurals name="lines">
        <item quantity="one">"a
b"</item>
        <item quantity="other">"a
b"</item>
    </plurals>
</resources>
`;
    const { quantities, inner } = exportArabic(multiline, 'x\ny');
    for (const qty of quantities) {
      expect(inner.get(qty)).toBe('"x\ny"');
    }
  });
});
