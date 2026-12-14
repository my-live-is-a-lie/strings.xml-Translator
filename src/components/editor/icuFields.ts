// The ICU branch editor's field bookkeeping: the textarea registry, the caret it last saw, and the insert
// that lands at the caret of the focused (or last focused) leaf. Plain functions over the values the editor
// owns, so nothing here holds state of its own.
import type { IcuField, IcuFieldPath } from '../../utils/qa/placeholderCheck';
import { getIcuLeafValue } from '../../utils/qa/placeholderCheck';
import { icuPathFromKey, icuPathKey } from './editorKeys';

/** The caret the editor last saw, for any of its fields. */
export type LastCursor = {
  fieldType: 'string' | 'plural' | 'array' | 'icu';
  quantity?: string;
  index?: number;
  /** Set for the ICU branch editor: path of the leaf that was last focused (`null` marks a text run). */
  icuField?: IcuFieldPath;
  start: number;
  end: number;
};

type IcuRefs = React.MutableRefObject<Record<string, HTMLTextAreaElement | null>>;

// Remembers a branch field's textarea and sizes it to its content (same as the plural fields)
export const registerIcuFieldIn = (refs: IcuRefs, key: string, el: HTMLTextAreaElement | null): void => {
  refs.current[key] = el;
  if (el) {
    const currentMin = parseFloat(el.style.minHeight) || 0;
    el.style.height = 'auto';
    const borderOffset = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.max(el.scrollHeight + borderOffset, currentMin)}px`;
  }
};

export const recordIcuCursorIn = (
  lastCursorRef: React.MutableRefObject<LastCursor | null>,
  el: HTMLTextAreaElement | null,
  path: IcuFieldPath
): void => {
  if (!el) return;
  lastCursorRef.current = {
    fieldType: 'icu',
    icuField: path,
    start: typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length,
    end: typeof el.selectionEnd === 'number' ? el.selectionEnd : el.value.length,
  };
};

// Inserts text at the caret of the focused (or last focused) branch field; false when there is none
export const insertIcuField = (
  model: IcuField[] | null,
  icuTextareaRefs: IcuRefs,
  lastCursorRef: React.MutableRefObject<LastCursor | null>,
  handleIcuFieldChange: (path: IcuFieldPath, typedValue: string) => void,
  adjustTextareaHeight: (el: HTMLTextAreaElement) => void,
  charToInsert: string
): boolean => {
  if (!model) return false;
  const refs = icuTextareaRefs.current;
  let path: IcuFieldPath | null = null;
  let caret: { start: number; end: number } | null = null;
  const focusedKey = Object.keys(refs).find((k) => refs[k] && refs[k] === document.activeElement);
  if (focusedKey) {
    path = icuPathFromKey(focusedKey);
  } else if (lastCursorRef.current?.fieldType === 'icu' && lastCursorRef.current.icuField) {
    path = lastCursorRef.current.icuField;
    caret = lastCursorRef.current;
  }
  if (!path) return false;
  const el = refs[icuPathKey(path)];
  const text = getIcuLeafValue(model, path);
  if (!el || text === null || text === undefined) return false;
  const start = caret ? Math.min(caret.start, text.length) : el.selectionStart;
  const end = caret ? Math.min(caret.end, text.length) : el.selectionEnd;
  let newText: string;
  let newCursor = start + charToInsert.length;
  if (charToInsert === '( - )' && start !== end) {
    const selected = text.substring(start, end);
    newText = text.substring(0, start) + `(${selected})` + text.substring(end);
    newCursor = start + selected.length + 2;
  } else if (charToInsert === '( - )') {
    newText = text.substring(0, start) + '( - )' + text.substring(end);
    newCursor = start + 5;
  } else {
    newText = text.substring(0, start) + charToInsert + text.substring(end);
  }
  lastCursorRef.current = { fieldType: 'icu', icuField: path, start: newCursor, end: newCursor };
  handleIcuFieldChange(path, newText);
  setTimeout(() => {
    adjustTextareaHeight(el);
    el.focus();
    el.setSelectionRange(newCursor, newCursor);
  }, 0);
  return true;
};
