import type { ResourceItem } from '../../types';

/**
 * An item the source file marks `translatable="false"`. Android does not translate it and does not want it
 * in a language file, so the app shows it read-only and leaves it out of every count that drives work.
 */
export function isLockedItem(item: Pick<ResourceItem, 'translatable'>): boolean {
  return item.translatable === false;
}

/** The items a person can actually work on: everything except the locked ones. */
export function translatableItems<T extends Pick<ResourceItem, 'translatable'>>(items: T[]): T[] {
  return items.filter((item) => !isLockedItem(item));
}
