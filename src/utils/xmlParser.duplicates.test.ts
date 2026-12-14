// @vitest-environment jsdom
// A resource name is unique in one file. A second entry with the same name used to stay in the list beside the
// first, and the export then wrote the name once with whichever value it found last. The first entry wins, and
// the import report names every duplicate with its count.
import { describe, expect, it } from 'vitest';
import { parseAndroidXml } from './xmlParser';
import { repairAndroidXml } from './xml/xmlRepair';
import { defaultExportOptions, generateAndroidXml } from './xml/xmlExporter';

const duplicated = `<resources>
    <string name="greeting">First value</string>
    <string name="greeting">Second value</string>
    <string name="other">Other</string>
</resources>
`;

const unique = `<resources>
    <string name="greeting">Hello</string>
    <string name="other">Other</string>
</resources>
`;

describe('a file with the same name twice', () => {
  it('keeps the first entry and drops the second', () => {
    const { items, errors } = parseAndroidXml(duplicated);
    expect(errors).toEqual([]);
    expect(items).toHaveLength(2);
    const greeting = items.find((i) => i.name === 'greeting');
    expect(greeting?.type).toBe('string');
    expect(greeting && greeting.type === 'string' ? greeting.source : undefined).toBe('First value');
    expect(greeting && greeting.type === 'string' ? greeting.rawSourceInner : undefined).toBe('First value');
  });

  it('keeps the first entry of a duplicated plural as well', () => {
    const xml = `<resources>
    <plurals name="files">
        <item quantity="one">%d file</item>
        <item quantity="other">%d files</item>
    </plurals>
    <plurals name="files">
        <item quantity="one">%d other file</item>
        <item quantity="other">%d other files</item>
    </plurals>
</resources>
`;
    const { items } = parseAndroidXml(xml);
    expect(items).toHaveLength(1);
    const plural = items[0];
    expect(plural.type === 'plural' ? plural.items[0].source : '').toBe('%d file');
  });

  it('reports the duplicate at import, with the name and the count', () => {
    const result = repairAndroidXml(duplicated);
    const found = result.reviewIssues.find((i) => i.category === 'duplicate-name');
    expect(found).toBeDefined();
    expect(found?.stringName).toBe('greeting');
    expect(found?.params?.count).toBe(2);
  });

  it('reports nothing when no name is repeated', () => {
    const result = repairAndroidXml(unique);
    expect(result.reviewIssues.some((i) => i.category === 'duplicate-name')).toBe(false);
  });

  it('does not hand the dropped entry comment to the item after it', () => {
    const xml = `<resources>
    <string name="greeting">First value</string>
    <!-- about the second -->
    <string name="greeting">Second value</string>
    <string name="other">Other</string>
</resources>
`;
    const { items } = parseAndroidXml(xml);
    expect(items.map((i) => i.name)).toEqual(['greeting', 'other']);
    // The comment describes the entry that was dropped, so no kept item may claim it.
    expect(items[0].comment ?? '').toBe('');
    expect(items[1].comment ?? '').toBe('');
  });

  it('writes the name once in the in-place export path as well', () => {
    const xml = `<resources>
    <string name="greeting">First value</string>
    <!-- about the second -->
    <string name="greeting">Second value</string>
    <string name="other">Other</string>
</resources>
`;
    const parsed = parseAndroidXml(xml);
    const items = parsed.items.map((item) =>
      item.type === 'string' ? { ...item, target: `T:${item.source}`, status: 'translated' as const } : item
    );
    const out = generateAndroidXml(items, defaultExportOptions, {
      rawSourceXml: xml,
      resourcesAttributes: parsed.resourcesAttributes,
      indentStyle: parsed.indentStyle,
      itemIndentStyle: parsed.itemIndentStyle,
      items,
      sourceLang: 'en',
      targetLang: 'ar',
    });
    expect(out.match(/name="greeting"/g)).toHaveLength(1);
    expect(out).toContain('T:First value');
    expect(out).not.toContain('Second value');
    expect(out).not.toContain('about the second');
    expect(out).toContain('name="other"');
  });
});
