import type { ResourceItem } from '../../types';

const len = (s: string): number => Array.from(s).length;

/** Characters of the original text and of the translation (plural forms and array items are added up). */
export function countItemChars(item: ResourceItem): { source: number; target: number } {
  if (item.type === 'string') return { source: len(item.source), target: len(item.target) };
  let source = 0;
  let target = 0;
  for (const part of item.items) {
    source += len(part.source);
    target += len(part.target);
  }
  return { source, target };
}
