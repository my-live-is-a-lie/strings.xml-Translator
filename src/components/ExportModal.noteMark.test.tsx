// @vitest-environment jsdom
// The warning mark under a marked line belongs beside the explanation, never in the number column.
// A file with no indentation (his: every line starts at column 0) leaves no room to the left of the
// note, and the mark used to be drawn there, under the sticky gutter that paints over it.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TranslationProject } from '../types';
import { ExportModal } from './ExportModal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// A placeholder that the translation drops: a blocking warning, so a note row is drawn.
const project: TranslationProject = {
  id: 'proj_note',
  name: 'Note',
  sourceFileName: 'strings.xml',
  sourceLang: 'en',
  targetLang: 'ar',
  targetLocaleName: 'Arabic',
  lastModified: 0,
  // No indentation, the way his file generates: the notes then start at the code column itself.
  indentStyle: '',
  itemIndentStyle: '',
  items: [
    {
      id: 'str_1',
      name: 'greeting',
      type: 'string',
      order: 0,
      status: 'translated',
      source: 'Hello %1$s',
      target: 'مرحبا',
    },
  ],
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const noteMark = () => {
  const note = document.querySelector('[data-collapsed-note] .preview-note');
  expect(note, 'the dialog should draw a note row').not.toBeNull();
  const mark = note!.querySelector('svg') as SVGElement | null;
  expect(mark, 'the note should carry its warning mark').not.toBeNull();
  return {
    noteLeft: parseFloat((note as HTMLElement).style.paddingLeft || '0'),
    markLeft: parseFloat(mark!.style.left || '0'),
  };
};

describe('the warning mark on an explanation row', () => {
  it('stays out of the number column when the line has no indentation', () => {
    act(() => {
      root.render(<ExportModal isOpen onClose={() => {}} project={project} />);
    });
    const { noteLeft, markLeft } = noteMark();
    // Never left of the note's own start: the gutter is painted there and hides it.
    expect(markLeft).toBeGreaterThanOrEqual(0);
    // And the text still starts one mark-width after it, so the mark sits beside the note.
    expect(noteLeft).toBe(markLeft + 12);
  });
});
