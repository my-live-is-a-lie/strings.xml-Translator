// The draft a translation is edited in: the item as the editor shows it, the formatting whitespace kept
// aside so the file keeps its exact layout, and the undo history. These are pure values and functions, so
// they live beside the editor rather than inside its file.
import type { ResourceItem } from '../../types';
import {
  toEditorItem,
  toStoredItem,
  splitFormattingEdges,
  sourceFormattingEdges,
  restoreFormattingEdges,
  splitInteriorIndents,
  restoreInteriorIndents,
  type FormattingEdges,
  type FormattingIndents,
} from '../../utils/newlines';

export const PLURAL_QUANTITY_LABELS_AR: Record<string, string> = {
  zero: 'صفر (0)',
  one: 'مفرد (1)',
  two: 'مثنى (2)',
  few: 'قلة (3–10)',
  many: 'كثرة (11–99)',
  other: 'أخرى (100+)',
};

export const PLURAL_QUANTITY_LABELS_EN: Record<string, string> = {
  zero: 'Zero (0)',
  one: 'One (1)',
  two: 'Two (2)',
  few: 'Few (3–10)',
  many: 'Many (11–99)',
  other: 'Other (100+)',
};

export const PLURAL_CATEGORY_NAMES_AR: Record<string, string> = {
  zero: 'صفر',
  one: 'مفرد',
  two: 'مثنى',
  few: 'قلة',
  many: 'كثرة',
  other: 'أخرى',
};

export const PLURAL_CATEGORY_NAMES_EN: Record<string, string> = {
  zero: 'Zero',
  one: 'One',
  two: 'Two',
  few: 'Few',
  many: 'Many',
  other: 'Other',
};

export interface DraftState {
  baseItem: ResourceItem;
  draftItem: ResourceItem;
  past: ResourceItem[];
  future: ResourceItem[];
  // Raw-XML formatting whitespace hidden from the plain editor (see splitFormattingEdges);
  // re-attached on save and before every QA check, so the stored file keeps its exact formatting.
  hiddenEdges: FormattingEdges | null;
  // The interior twin: pretty-print indentation at line starts (see splitInteriorIndents),
  // hidden from the raw text view and re-attached the same way.
  hiddenIndents: FormattingIndents | null;
  // Stored form of the text that was on screen when the review flag was (re)set: the
  // baseline of the content-based rule. The flag can be set over unsaved edits (paste or
  // type, then flag without saving), so the baseline is what the user saw, not only the
  // persisted item. Null/absent once that session is gone (save or navigation).
  flagBaseline?: ResourceItem | null;
}

/** Same translatable text? Used by the content-based review-flag rule. */
export const itemTextEquals = (a: ResourceItem, b: ResourceItem): boolean => {
  if (a.type === 'string' && b.type === 'string') return a.target === b.target;
  if ((a.type === 'plural' || a.type === 'array') && (b.type === 'plural' || b.type === 'array')) {
    return a.items.length === b.items.length && a.items.every((x, i) => x.target === b.items[i].target);
  }
  return false;
};

export const hasAnyText = (it: ResourceItem): boolean =>
  it.type === 'string' ? !!it.target.trim() : it.items.some((x) => !!x.target.trim());

/** Stored form of what a draft session shows: the baseline a freshly set flag refers to. */
export const draftStoredBaseline = (curr: DraftState): ResourceItem => {
  const d = curr.draftItem;
  if (d.type === 'string' && (curr.hiddenEdges || curr.hiddenIndents)) {
    const target = restoreFormattingEdges(restoreInteriorIndents(d.target, curr.hiddenIndents), curr.hiddenEdges);
    return toStoredItem(target === d.target ? d : { ...d, target });
  }
  return toStoredItem(d);
};

/**
 * A fresh draft for an item. The editor hides the raw-XML formatting whitespace at the edges of
 * the target (blank lines, indentation and their space markers) and keeps it in hiddenEdges, so
 * the translator sees and edits only the text that needs translating — in the plain textarea,
 * in the ICU fields view and in the raw text view alike — and cannot corrupt the file's
 * original formatting. The whitespace is re-attached on save and before every QA check. The ICU
 * branch editor is unaffected: its model restores structural whitespace runs from the source.
 */
export const freshDraftState = (it: ResourceItem): DraftState => {
  const editorItem = toEditorItem(it);
  if (editorItem.type === 'string') {
    // The source's own core lines up line-by-line with the target's core for indent pairing.
    const sourceCore = splitFormattingEdges(editorItem.source, editorItem.source).core;
    const { core, edges } = splitFormattingEdges(editorItem.source, editorItem.target);
    const { display, indents } = splitInteriorIndents(sourceCore, core);
    if (edges || indents) {
      return {
        baseItem: it,
        draftItem: { ...editorItem, target: display },
        past: [],
        future: [],
        hiddenEdges: edges,
        hiddenIndents: indents,
      };
    }
    // Nothing of its own to hide: an untranslated string still borrows the source's formatting
    // edges and interior indentation, so a fresh translation saves with the file's formatting
    // (and its line-break count) instead of tripping the line-break save gate. Indentation is
    // borrowed only for a truly empty target: an existing translation keeps its own layout
    // byte-identically.
    const borrowed = sourceFormattingEdges(editorItem.source);
    const borrowedIndents =
      !editorItem.target.trim() && editorItem.source
        ? splitInteriorIndents(sourceCore, sourceCore).indents
        : null;
    if (borrowed || borrowedIndents) {
      return {
        baseItem: it,
        draftItem: editorItem,
        past: [],
        future: [],
        hiddenEdges: borrowed,
        hiddenIndents: borrowedIndents,
      };
    }
  }
  return { baseItem: it, draftItem: editorItem, past: [], future: [], hiddenEdges: null, hiddenIndents: null };
};

/**
 * The singular and plural source lines a plural item shows above its forms, whatever forms the target
 * language has: the item's own source when it has one, otherwise the normalised item's.
 */
export const pluralSourceBoxesFor = (
  draftItem: ResourceItem,
  normalizedPluralItems: ReadonlyArray<{ quantity: string; source: string }>
): Array<{ quantity: 'one' | 'other'; text: string }> =>
  draftItem.type === 'plural'
    ? (['one', 'other'] as const).flatMap((q) => {
        const raw =
          draftItem.items.find((x) => x.quantity === q)?.source ??
          normalizedPluralItems.find((x) => x.quantity === q)?.source;
        if (!raw || !raw.trim()) return [];
        const core = splitFormattingEdges(raw, raw).core;
        return [{ quantity: q, text: splitInteriorIndents(core, core).display }];
      })
    : [];

