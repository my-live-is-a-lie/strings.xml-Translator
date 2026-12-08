import { describe, expect, it } from 'vitest';
import type { ResourceItem } from '../../types';
import { findSearchHits, indexNameLines, resolveIssueLine, stripSubKeyPrefix } from './previewLines';

const xml = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<resources>',
  '    <string name="title">Hello</string>',
  '    <plurals name="songs">',
  '        <item quantity="one">%d song</item>',
  '        <item quantity="other">%d songs</item>',
  '    </plurals>',
  '    <string-array name="days">',
  '        <item>Mon</item>',
  '        <item>Tue</item>',
  '    </string-array>',
  '</resources>',
];
const nameIndex = indexNameLines(xml);
const plural = { type: 'plural' } as Pick<ResourceItem, 'type'>;
const array = { type: 'array' } as Pick<ResourceItem, 'type'>;
const string = { type: 'string' } as Pick<ResourceItem, 'type'>;

describe('resolveIssueLine', () => {
  it('puts a plain string issue on its own line', () => {
    expect(resolveIssueLine(xml, nameIndex, { itemName: 'title' }, string)).toBe(2);
  });

  it('puts a block-level issue on the header', () => {
    expect(resolveIssueLine(xml, nameIndex, { itemName: 'songs' }, plural)).toBe(3);
  });

  it('puts a plural issue on the item that carries its quantity', () => {
    expect(resolveIssueLine(xml, nameIndex, { itemName: 'songs', subKey: 'other' }, plural)).toBe(5);
  });

  it('falls back to the header when the quantity is not in the block', () => {
    expect(resolveIssueLine(xml, nameIndex, { itemName: 'songs', subKey: 'few' }, plural)).toBe(3);
  });

  it('puts an array issue on the Nth item (sub-keys are 1-based "#N")', () => {
    expect(resolveIssueLine(xml, nameIndex, { itemName: 'days', subKey: '#2' }, array)).toBe(9);
  });

  it('returns -1 for a name that is not in the file', () => {
    expect(resolveIssueLine(xml, nameIndex, { itemName: 'missing' }, string)).toBe(-1);
  });

  it('does not run an odd sub-key as a regular expression', () => {
    expect(resolveIssueLine(xml, nameIndex, { itemName: 'songs', subKey: 'o.e' }, plural)).toBe(3);
  });
});

describe('indexNameLines', () => {
  it('agrees with a plain scan for the first line that carries each name', () => {
    for (const name of ['title', 'songs', 'days']) {
      expect(nameIndex.get(name)).toBe(xml.findIndex((line) => line.includes(`name="${name}"`)));
    }
  });
});

describe('findSearchHits', () => {
  it('finds several hits on one line as separate stops, in reading order', () => {
    const hits = findSearchHits(['a b a', 'x', 'a'], 'a');
    expect(hits.map((h) => [h.line, h.start, h.end, h.index])).toEqual([
      [0, 0, 1, 0],
      [0, 4, 5, 1],
      [2, 0, 1, 2],
    ]);
  });

  it('ignores case', () => {
    expect(findSearchHits(['<String NAME="x">'], 'name')).toHaveLength(1);
  });

  it('returns nothing for an empty term', () => {
    expect(findSearchHits(['abc'], '')).toEqual([]);
  });

  it('keeps columns aligned after a character that grows when lower-cased', () => {
    // "İ".toLowerCase() is two code units; a naive lower-cased haystack would shift "key" right by one.
    const line = 'İ key';
    const [hit] = findSearchHits([line], 'key');
    expect(line.slice(hit.start, hit.end)).toBe('key');
  });
});

describe('stripSubKeyPrefix', () => {
  it('removes both prefix styles the QA messages use', () => {
    expect(stripSubKeyPrefix('[one] Missing placeholder: %d', 'one')).toBe('Missing placeholder: %d');
    expect(stripSubKeyPrefix('#2: Some fields are empty', '#2')).toBe('Some fields are empty');
  });

  it('leaves a message without a prefix alone', () => {
    expect(stripSubKeyPrefix('Missing placeholder', 'one')).toBe('Missing placeholder');
    expect(stripSubKeyPrefix('[one] text', undefined)).toBe('[one] text');
  });
});
