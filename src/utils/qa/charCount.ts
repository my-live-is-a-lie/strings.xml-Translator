import { ResourceItem } from '../../types';
import { buildIcuFields, type IcuField } from './placeholderCheck';

/**
 * Characters of text an ICU message carries, its syntax aside: the clause bodies and the runs
 * between blocks count, while the keywords (`plural`, `few`), the braces and the whitespace that
 * only formats the message (the indentation copied from the XML, the space around a block) do not.
 * The same walk covers a plain string, which parses as one text run.
 */
function countText(fields: IcuField[]): number {
  let chars = 0;
  for (const field of fields) {
    if (field.kind === 'text') {
      chars += field.value.trim().length;
      continue;
    }
    for (const clause of field.clauses) {
      // A body holding a block of its own (a plural inside a select) is text in its own clauses,
      // not one string with braces in it: descend when it parses as a block.
      const nested = clause.children ?? (clause.value.includes('{') ? buildIcuFields(clause.value) : null);
      chars += nested ? countText(nested) : clause.value.trim().length;
    }
  }
  return chars;
}

/**
 * Text characters in one message. A message whose block does not parse (a half-typed raw ICU
 * string, say) has no fields to walk, so its own text is counted as it stands.
 */
export function messageTextLength(text: string): number {
  const fields = buildIcuFields(text);
  return fields ? countText(fields) : text.trim().length;
}

/**
 * What the editor's counter shows for an item: the text on each side, never the ICU scaffolding,
 * and never a plural category the editor added for the target language. Such a category copies
 * the `other` form as its reference, so counting it as source text would inflate the source side;
 * it counts on the target side as soon as it holds a translation, because that text is saved.
 */
export function itemCharCounts(item: ResourceItem): { source: number; target: number; anyFilled: boolean } {
  if (item.type === 'string') {
    return {
      source: messageTextLength(item.source),
      target: messageTextLength(item.target),
      anyFilled: item.target.trim() !== '',
    };
  }
  const forms: { source: string; target: string; added?: boolean }[] = item.items;
  const sum = (list: typeof forms, side: 'source' | 'target') =>
    list.reduce((n, form) => n + messageTextLength(form[side]), 0);
  return {
    source: sum(
      forms.filter((form) => !form.added),
      'source'
    ),
    target: sum(forms, 'target'),
    anyFilled: forms.some((form) => form.target.trim() !== ''),
  };
}
