// @vitest-environment jsdom
// The counter under the translation fields: the numbers, and what a screen reader hears for them.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SingleStringItem } from '../types';
import { EditorReviewRow } from './SourceChangeDiff';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const item: SingleStringItem = {
  id: 'str_minutes_ago_0',
  name: 'minutes_ago',
  type: 'string',
  order: 0,
  status: 'translated',
  source: '{minutes, plural,\n    few {# minutes}\n    many {# minutes}\n    other {# minutes}\n} ago',
  target:
    '{minutes, plural,\nzero {# من الدقائق} one {# من الدقائق} two {# من الدقائق} few {# من الدقائق} many {# من الدقائق} other {# من الدقائق}\n}منذ',
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (value: SingleStringItem) => {
  act(() => {
    root.render(<EditorReviewRow item={value} onUpdate={() => {}} />);
  });
};

describe('EditorReviewRow counter', () => {
  it('shows translated text over source text, not the length of the whole ICU message', () => {
    render(item);
    expect(host.textContent).toContain('75/30');
    expect(host.textContent).not.toContain('140/86');
  });

  it('names the numbers for a screen reader and says there is no limit', () => {
    render(item);
    const chip = host.querySelector('[role="img"]');
    expect(chip?.getAttribute('aria-label')).toContain('75/30');
    expect(chip?.getAttribute('aria-label')).toContain('ولا يوجد حد أقصى');
  });
});
