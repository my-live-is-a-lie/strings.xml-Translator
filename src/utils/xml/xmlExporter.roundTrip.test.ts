// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { encodeAndroidXmlString, generateAndroidXml, defaultExportOptions } from './xmlExporter';
import { parseAndroidXml } from '../xmlParser';
import { toEditorText, toStoredText } from '../newlines';
import type { ResourceItem } from '../../types';

const parses = (xml: string): boolean =>
  new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror') === null;

/** The file, its items as the editor stores them (target = source), and the export of that. */
const roundTrip = (file: string, edit?: (items: ResourceItem[]) => ResourceItem[]) => {
  const parsed = parseAndroidXml(file);
  const asTranslated = parsed.items.map((it): ResourceItem => {
    if (it.type === 'string') return { ...it, target: toStoredText(toEditorText(it.source)), status: 'translated' };
    return {
      ...it,
      items: it.items.map((x) => ({ ...x, target: toStoredText(toEditorText(x.source)) })),
    } as ResourceItem;
  });
  const items = edit ? edit(asTranslated) : asTranslated;
  const out = generateAndroidXml(items, defaultExportOptions, {
    rawSourceXml: file,
    resourcesAttributes: parsed.resourcesAttributes,
    indentStyle: parsed.indentStyle,
    itemIndentStyle: parsed.itemIndentStyle,
    items,
  });
  return { out, items };
};

const arrayFile = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string-array name="choices">
        <item>"Can't go"</item>
        <item>"  two  "</item>
        <item>plain</item>
    </string-array>
</resources>
`;

const pluralFile = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <plurals name="count">
        <item quantity="one">"Can't go"</item>
        <item quantity="other">%d items</item>
    </plurals>
</resources>
`;

describe('a quoted source value survives a round trip', () => {
  it('in a string-array, with one item left untranslated', () => {
    // The second item stays untranslated, so the file is rebuilt from the items and not written in place.
    const { out } = roundTrip(arrayFile, (items) =>
      items.map((it) =>
        it.type === 'array'
          ? ({
              ...it,
              items: it.items.map((x, i) => (i === 1 ? { ...x, target: '' } : x)),
            } as ResourceItem)
          : it
      )
    );
    expect(parses(out)).toBe(true);
    const doc = new DOMParser().parseFromString(out, 'application/xml');
    const values = [...doc.querySelectorAll('string-array item')].map((el) => el.innerHTML);
    // The quotes are what keeps the apostrophe and the spaces: without them aapt2 refuses the build and the
    // spaces are trimmed away.
    expect(values).toEqual(['"Can\'t go"', '"  two  "', 'plain']);
  });

  it('in a plurals item whose translation carries an apostrophe', () => {
    const { out } = roundTrip(pluralFile, (items) =>
      items.map((it) =>
        it.type === 'plural'
          ? ({
              ...it,
              items: it.items.map((x) => (x.quantity === 'other' ? { ...x, target: "Can't fit %d" } : x)),
            } as ResourceItem)
          : it
      )
    );
    expect(parses(out)).toBe(true);
    const values = [...new DOMParser().parseFromString(out, 'application/xml').querySelectorAll('plurals item')].map(
      (el) => el.innerHTML
    );
    expect(values).toEqual(['"Can\'t go"', '"Can\'t fit %d"']);
  });

  it('in a plain string rebuilt without the raw file', () => {
    const items: ResourceItem[] = [
      { id: 's1', name: 'x', type: 'string', order: 0, source: "Can't go", target: '', status: 'untranslated' },
    ];
    const out = generateAndroidXml(items, { ...defaultExportOptions, fallbackToSource: true });
    expect(new DOMParser().parseFromString(out, 'application/xml').querySelector('string')?.innerHTML).toBe(
      '"Can\'t go"'
    );
  });
});

describe('a line added inside a formatted block', () => {
  const source = '\n        {count, plural,\n            other {# notifications}\n        }\n    ';

  it('becomes the escape, and the formatting line after it stays a formatting line', () => {
    // The translator split one branch over two lines; the branch lines keep the block's indentation.
    const target = '\n        {count, plural,\n            other {# notifications}\n            and more}\n        }\n    ';
    const out = encodeAndroidXmlString(target, false, source);
    const added = out.split('\n').find((line) => line.includes('and more'));
    expect(added).toContain('\\n');
    // Every other line still starts where the source's does, so the layout is untouched.
    expect(out.replace(/\\n/, '\n')).toBe(target);
  });
});
