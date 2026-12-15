// @vitest-environment jsdom
// A file whose body could not be read stays in the list but cannot be opened. Clicking it must say so on
// the row instead of closing the list on a file that is not there.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredXmlFile, TranslationProject } from '../types';
import { UI_STRINGS } from '../i18n/uiStrings';
import { getActiveLanguage } from '../i18n/i18n';
import { FilesModal } from './FilesModal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const lang = () => (getActiveLanguage() === 'ar' ? 'ar' : 'en');

const project = {
  id: 'proj_good',
  name: 'Good',
  sourceFileName: 'strings.xml',
  sourceLang: 'en',
  targetLang: 'ar',
  targetLocaleName: 'Arabic',
  lastModified: 0,
  items: [
    { id: 's1', name: 'hello', type: 'string', order: 0, status: 'translated', source: 'Hello', target: 'أهلاً' },
  ],
} as unknown as TranslationProject;

const readable = {
  id: 'good',
  name: 'good',
  createdAt: 1,
  lastModified: 1,
  targetLang: 'ar',
  sourceLang: 'en',
  project,
  originalItems: project.items,
  originalRawXml: '<resources />',
} as unknown as StoredXmlFile;

// What a file whose body would not parse looks like: the entry is there, the project is not.
const unreadable = { id: 'bad', name: 'bad', createdAt: 1, lastModified: 1, targetLang: 'ar', sourceLang: 'en' } as unknown as StoredXmlFile;

let host: HTMLDivElement;
let root: Root;
let onSelectFile: ReturnType<typeof vi.fn<(id: string) => void>>;
let onClose: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  onSelectFile = vi.fn<(id: string) => void>();
  onClose = vi.fn<() => void>();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = () => {
  act(() => {
    root.render(
      <FilesModal
        isOpen
        onClose={onClose}
        storedFiles={[unreadable, readable]}
        activeFileId={null}
        currentProject={project}
        onSelectFile={onSelectFile}
        onRenameFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onResetFile={vi.fn()}
        onOpenImport={vi.fn()}
      />
    );
  });
};

const rowFor = (name: string) =>
  Array.from(document.querySelectorAll('div')).find(
    (el) => el.className.includes('rounded-xl') && (el.textContent ?? '').includes(name)
  ) as HTMLElement | undefined;

describe('a file whose body could not be read', () => {
  it('says so on the row and does not open or close anything', async () => {
    render();
    const row = rowFor('bad');
    expect(row, 'the unreadable file is still listed').toBeTruthy();

    await act(async () => {
      row!.click();
    });

    expect(onSelectFile, 'there is no project to open').not.toHaveBeenCalled();
    expect(onClose, 'the list stays so the message can be read').not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(UI_STRINGS.could_not_read_this_file[lang()]);
  });

  it('still opens a file whose body was read', async () => {
    render();
    const row = rowFor('good');
    expect(row).toBeTruthy();

    await act(async () => {
      row!.click();
    });

    expect(onSelectFile).toHaveBeenCalledWith('good');
    expect(onClose).toHaveBeenCalled();
  });
});
