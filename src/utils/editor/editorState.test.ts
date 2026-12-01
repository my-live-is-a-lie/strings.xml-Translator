import { describe, it, expect } from 'vitest';
import { dropPreviousSourceWhenSaved, clearReviewOnEdit } from './editorState';
import type { ResourceItem } from '../../types';

const mk = (o: Record<string, unknown>) => ({ id: 'a', name: 'a', type: 'string', source: 's', target: 't', ...o }) as unknown as ResourceItem;

describe('dropPreviousSourceWhenSaved', () => {
  it('clears the new/updated flag once the string is translated and saved', () => {
    const out = dropPreviousSourceWhenSaved(mk({ status: 'translated', sourceChange: 'added' }));
    expect(out.sourceChange).toBeUndefined();
  });
  it('keeps the flag while the string is not translated yet', () => {
    const out = dropPreviousSourceWhenSaved(mk({ status: 'untranslated', sourceChange: 'added' }));
    expect(out.sourceChange).toBe('added');
  });
});

describe('clearReviewOnEdit', () => {
  it('takes the review mark off when the text changes', () => {
    const out = clearReviewOnEdit(mk({ status: 'needs_review', target: 'old' }), mk({ status: 'needs_review', target: 'new' }));
    expect(out.status).toBe('translated');
  });
  it('keeps the mark when the text is the same (box ticked again)', () => {
    const out = clearReviewOnEdit(mk({ status: 'needs_review', target: 'same' }), mk({ status: 'needs_review', target: 'same' }));
    expect(out.status).toBe('needs_review');
  });
  it('does not touch a string that was not marked', () => {
    const out = clearReviewOnEdit(mk({ status: 'translated', target: 'a' }), mk({ status: 'translated', target: 'b' }));
    expect(out.status).toBe('translated');
  });
  it('handles plural forms', () => {
    const pl = (t: string) => ({ id: 'p', name: 'p', type: 'plural', status: 'needs_review', items: [{ quantity: 'one', source: 's', target: t }] }) as unknown as ResourceItem;
    expect(clearReviewOnEdit(pl('a'), pl('b')).status).toBe('translated');
  });
});
