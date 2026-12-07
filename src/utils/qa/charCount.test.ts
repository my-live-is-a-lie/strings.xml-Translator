import { describe, expect, it } from 'vitest';
import type { ArrayStringItem, PluralStringItem, SingleStringItem } from '../../types';
import { normalizePluralsForLanguage } from '../xmlParser';
import { itemCharCounts, messageTextLength } from './charCount';

// The shape he reported: an English plural with a text run after the block, translated into the
// six Arabic categories the editor adds. Raw, the two messages are 86 and 140 characters long.
const pluralSource = '{minutes, plural,\n    few {# minutes}\n    many {# minutes}\n    other {# minutes}\n} ago';
const pluralTarget =
  '{minutes, plural,\nzero {# من الدقائق} one {# من الدقائق} two {# من الدقائق} few {# من الدقائق} many {# من الدقائق} other {# من الدقائق}\n}منذ';

const stringItem = (source: string, target: string): SingleStringItem => ({
  id: 'str_minutes_ago_0',
  name: 'minutes_ago',
  type: 'string',
  order: 0,
  source,
  target,
  status: 'translated',
});

const pluralItem = (): PluralStringItem => ({
  id: 'plu_unread_0',
  name: 'unread',
  type: 'plural',
  order: 0,
  status: 'translated',
  items: [
    { quantity: 'one', source: 'You have %d unread notification', target: 'لديك إشعار واحد غير مقروء' },
    { quantity: 'other', source: 'You have %d unread notifications', target: 'لديك %d إشعارات غير مقروءة' },
  ],
});

describe('messageTextLength', () => {
  it('counts the text of a plain string and ignores the whitespace around it', () => {
    expect(messageTextLength('Alarm')).toBe(5);
    expect(messageTextLength('  Alarm  ')).toBe(5);
  });

  it('leaves out ICU keywords, braces and the indentation of a block', () => {
    // "# minutes" three times plus the "ago" run after the block.
    expect(messageTextLength(pluralSource)).toBe(30);
    expect(pluralSource.length).toBe(86);
  });

  it('counts a block nested inside a clause by its own bodies', () => {
    const nested =
      '{g, select,\n male {{n, plural, one {He did # task} other {He did # tasks}}}\n other {{n, plural, one {They did # task} other {They did # tasks}}}\n}';
    expect(messageTextLength(nested)).toBe(58);
  });

  it('counts the message as it stands when its block does not parse', () => {
    // No fields to walk, so the text is counted as it is, minus the whitespace around it.
    expect(messageTextLength('  {count, plural, one {رسالة}  ')).toBe(27);
  });
});

describe('itemCharCounts', () => {
  it('reports translated text against source text for an ICU string', () => {
    expect(itemCharCounts(stringItem(pluralSource, pluralTarget))).toEqual({ source: 30, target: 75, anyFilled: true });
  });

  it('never counts a plural category the editor added as source text', () => {
    const item = pluralItem();
    const [normalized] = normalizePluralsForLanguage([item], 'ar') as PluralStringItem[];
    expect(normalized.items.filter((form) => form.added).map((form) => form.quantity)).toEqual(['zero', 'two', 'few', 'many']);
    // The two forms the source really has, not the four copies of "other" the editor shows.
    expect(itemCharCounts(normalized).source).toBe(63);
    expect(normalized.items.reduce((n, form) => n + form.source.length, 0)).toBe(191);
  });

  it('counts an added plural category once it holds a translation', () => {
    const [normalized] = normalizePluralsForLanguage([pluralItem()], 'ar') as PluralStringItem[];
    const filled: PluralStringItem = {
      ...normalized,
      items: normalized.items.map((form) => (form.quantity === 'few' ? { ...form, target: 'لديك إشعارات قليلة' } : form)),
    };
    const before = itemCharCounts(normalized);
    const after = itemCharCounts(filled);
    expect(after.source).toBe(before.source);
    expect(after.target).toBe(before.target + 'لديك إشعارات قليلة'.length);
  });

  it('sums the items of an array and reports nothing translated while it is empty', () => {
    const item: ArrayStringItem = {
      id: 'arr_levels_0',
      name: 'levels',
      type: 'array',
      order: 0,
      status: 'untranslated',
      items: [
        { index: 1, source: 'Low', target: '' },
        { index: 2, source: 'High', target: 'مرتفع' },
      ],
    };
    expect(itemCharCounts(item)).toEqual({ source: 7, target: 5, anyFilled: true });
    expect(itemCharCounts({ ...item, items: item.items.map((entry) => ({ ...entry, target: '' })) }).anyFilled).toBe(false);
  });
});
