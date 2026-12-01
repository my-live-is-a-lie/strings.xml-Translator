import { describe, it, expect } from 'vitest';
import { countItemChars } from './charCount';
import type { ResourceItem } from '../../types';

const base = { id: 'a', name: 'a', order: 0, status: 'translated' } as const;

describe('countItemChars', () => {
  it('counts a string', () => {
    const it1 = { ...base, type: 'string', source: 'Save', target: 'يحفظ!' } as ResourceItem;
    expect(countItemChars(it1)).toEqual({ source: 4, target: 5 });
  });
  it('counts an empty translation as 0', () => {
    const it1 = { ...base, type: 'string', source: 'Save', target: '' } as ResourceItem;
    expect(countItemChars(it1)).toEqual({ source: 4, target: 0 });
  });
  it('adds up plural forms and array items', () => {
    const pl = {
      ...base,
      type: 'plural',
      items: [
        { quantity: 'one', source: 'abc', target: 'xy' },
        { quantity: 'other', source: 'abcd', target: '' },
      ],
    } as ResourceItem;
    expect(countItemChars(pl)).toEqual({ source: 7, target: 2 });
    const ar = { ...base, type: 'array', items: [{ index: 0, source: 'a', target: 'b' }, { index: 1, source: 'cc', target: 'dd' }] } as ResourceItem;
    expect(countItemChars(ar)).toEqual({ source: 3, target: 3 });
  });
  it('counts an emoji as one character', () => {
    const it1 = { ...base, type: 'string', source: 'a😀', target: '' } as ResourceItem;
    expect(countItemChars(it1).source).toBe(2);
  });
});
