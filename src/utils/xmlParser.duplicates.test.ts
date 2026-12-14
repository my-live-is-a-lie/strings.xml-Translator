// @vitest-environment jsdom
// A resource name is unique in one file. A second entry with the same name used to stay in the list beside the
// first, and the export then wrote the name once with whichever value it found last. The first entry wins, and
// the import report names every duplicate with its count.
import { describe, expect, it } from 'vitest';
import { parseAndroidXml } from './xmlParser';
import { repairAndroidXml } from './xml/xmlRepair';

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
});
