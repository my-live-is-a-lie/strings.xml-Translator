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

describe('a translation in another language keeps the layout it inherited', () => {
  it('an Arabic text with the same number of lines adds no line break', () => {
    const source = '\n    Hello world\n    second line\n';
    const target = '\n    مرحبا بالعالم\n    السطر الثاني\n';
    expect(encodeAndroidXmlString(target, false, source)).toBe(target);
  });

  it('Arabic plural categories the source does not have are still layout lines', () => {
    const source = '\n        {count, plural,\n            one {# notification}\n            other {# notifications}\n        }\n    ';
    // Arabic uses zero, two, few and many as well, so the translation has more lines than the source.
    const target =
      '\n        {count, plural,\n            zero {لا إشعارات}\n            one {إشعار واحد}\n            two {إشعاران}\n            few {# إشعارات}\n            many {# إشعاراً}\n            other {# إشعار}\n        }\n    ';
    expect(encodeAndroidXmlString(target, false, source)).toBe(target);
  });
});

describe('a source value the file did not quote', () => {
  it('keeps its own double space without gaining quotes', () => {
    const file = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string-array name="plain">
        <item>a  b</item>
        <item>second</item>
    </string-array>
</resources>
`;
    const { out } = roundTrip(file, (items) =>
      items.map((it) =>
        it.type === 'array' ? ({ ...it, items: it.items.map((x, i) => (i === 0 ? { ...x, target: 'a  b' } : x)) } as ResourceItem) : it
      )
    );
    const values = [...new DOMParser().parseFromString(out, 'application/xml').querySelectorAll('string-array item')].map(
      (el) => el.innerHTML
    );
    expect(values[0]).toBe('a  b');
  });
});

describe('a quoted value written on its own line inside an item', () => {
  const file = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string-array name="quoted">
        <item>
            "abc"
        </item>
        <item>plain</item>
    </string-array>
    <plurals name="quoted_count">
        <item quantity="one">
            "abc"
        </item>
        <item quantity="other">%d items</item>
    </plurals>
</resources>
`;

  it('is quoted once, not twice, in an array and in a plural', () => {
    const parsed = parseAndroidXml(file);
    const items = parsed.items.map((it): ResourceItem => {
      if (it.type === 'array') {
        return { ...it, items: it.items.map((x, i) => (i === 1 ? { ...x, target: 'translated' } : x)) } as ResourceItem;
      }
      if (it.type === 'plural') {
        return { ...it, items: it.items.map((x) => (x.quantity === 'other' ? { ...x, target: 'تم %d' } : x)) } as ResourceItem;
      }
      return it;
    });
    const out = generateAndroidXml(items, defaultExportOptions, {
      rawSourceXml: file,
      resourcesAttributes: parsed.resourcesAttributes,
      indentStyle: parsed.indentStyle,
      itemIndentStyle: parsed.itemIndentStyle,
      items,
    });
    const doc = new DOMParser().parseFromString(out, 'application/xml');
    expect([...doc.querySelectorAll('string-array item')].map((el) => el.innerHTML)).toEqual(['"abc"', 'translated']);
    expect([...doc.querySelectorAll('plurals item')].map((el) => el.innerHTML)).toEqual(['"abc"', 'تم %d']);
  });
});

describe('a line break inside a quoted source value', () => {
  const file = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string-array name="multiline">
        <item>"a
b"</item>
        <item>plain</item>
    </string-array>
    <plurals name="multiline_count">
        <item quantity="one">"a
b"</item>
        <item quantity="other">%d items</item>
    </plurals>
</resources>
`;

  it('keeps the break, in an array and in a plural', () => {
    const parsed = parseAndroidXml(file);
    const items = parsed.items.map((it): ResourceItem => {
      if (it.type === 'array') {
        return { ...it, items: it.items.map((x, i) => (i === 1 ? { ...x, target: 'translated' } : x)) } as ResourceItem;
      }
      if (it.type === 'plural') {
        return { ...it, items: it.items.map((x) => (x.quantity === 'other' ? { ...x, target: 'تم %d' } : x)) } as ResourceItem;
      }
      return it;
    });
    const out = generateAndroidXml(items, defaultExportOptions, {
      rawSourceXml: file,
      resourcesAttributes: parsed.resourcesAttributes,
      indentStyle: parsed.indentStyle,
      itemIndentStyle: parsed.itemIndentStyle,
      items,
    });
    const doc = new DOMParser().parseFromString(out, 'application/xml');
    // The break is the file's own and aapt2 keeps it inside the quotes: it is written back, not flattened.
    expect([...doc.querySelectorAll('string-array item')].map((el) => el.innerHTML)[0]).toBe('"a\nb"');
    expect([...doc.querySelectorAll('plurals item')].map((el) => el.innerHTML)[0]).toBe('"a\nb"');
  });
});
