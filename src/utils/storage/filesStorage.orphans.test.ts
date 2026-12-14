// @vitest-environment jsdom
// A body is stored under its own key, next to a small entry in the file list. Deleting the entry has to
// take the body with it, including a body an earlier session left behind: those are what fill the quota
// until saving starts to fail.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredXmlFile } from '../../types';
import { FILE_BODY_PREFIX, SAVED_FILES_STORAGE_KEY } from './storageKeys';

// Whether the store has finished loading. The sweep must not run before that, so tests steer it.
let storageReady = true;
vi.mock('./storage', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    isStorageInitialized: () => storageReady,
    getStorageInitState: () => (storageReady ? 'ready' : 'pending'),
  };
});

type StorageModule = typeof import('./storage');
type FilesStorageModule = typeof import('./filesStorage');

const bodyKeys = (storage: StorageModule) => storage.listStoredKeys(FILE_BODY_PREFIX);

const body = (name: string) =>
  JSON.stringify({
    project: { id: `proj_${name}`, name, items: [] },
    originalItems: [],
    originalRawXml: '<resources />',
  });

const meta = (id: string, name: string) =>
  JSON.stringify([
    { id, name, createdAt: 1, lastModified: 1, targetLang: 'ar', sourceLang: 'en', itemCount: 0 },
  ]);

const storedFile = (id: string, name: string): StoredXmlFile =>
  ({
    id,
    name,
    createdAt: 1,
    lastModified: 1,
    targetLang: 'ar',
    sourceLang: 'en',
    project: { id: `proj_${id}`, name, items: [] },
    originalItems: [],
    originalRawXml: '<resources />',
  }) as unknown as StoredXmlFile;

let storage: StorageModule;
let filesStorage: FilesStorageModule;

beforeEach(async () => {
  storageReady = true;
  vi.resetModules();
  storage = await import('./storage');
  filesStorage = await import('./filesStorage');
  // The mocked storage instance is shared by the tests in this file, so each one starts from a clean store.
  for (const key of storage.listStoredKeys(FILE_BODY_PREFIX)) storage.removeStoredItem(key);
  storage.removeStoredItem(SAVED_FILES_STORAGE_KEY);
});

afterEach(() => {
  window.localStorage.clear();
  vi.resetModules();
});

describe('deleting a saved file', () => {
  it('takes its body with it and leaves the other bodies alone', () => {
    filesStorage.saveStoredFiles([storedFile('f1', 'one'), storedFile('f2', 'two')]);
    // Reading flushes the scheduled body writes, so both bodies exist before the delete.
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'f1')).not.toBeNull();
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'f2')).not.toBeNull();

    filesStorage.deleteStoredFile('f1');

    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'f1')).toBeNull();
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'f2')).not.toBeNull();
    expect(bodyKeys(storage)).toEqual([FILE_BODY_PREFIX + 'f2']);
  });

  it('takes a body an earlier session left behind, which this session never loaded', () => {
    // What a new session starts from: one file in the list, and the body of a file deleted last time.
    storage.setStoredItem(SAVED_FILES_STORAGE_KEY, meta('f1', 'one'));
    storage.setStoredItem(FILE_BODY_PREFIX + 'f1', body('one'));
    storage.setStoredItem(FILE_BODY_PREFIX + 'gone', body('gone'));
    expect(bodyKeys(storage).sort()).toEqual([FILE_BODY_PREFIX + 'f1', FILE_BODY_PREFIX + 'gone']);

    filesStorage.deleteStoredFile('f1');

    expect(bodyKeys(storage), 'no body may survive the file it belongs to').toEqual([]);
  });

  it('sweeps orphans left by an earlier session even when nothing is deleted now', () => {
    storage.setStoredItem(FILE_BODY_PREFIX + 'orphan_a', body('a'));
    storage.setStoredItem(FILE_BODY_PREFIX + 'orphan_b', body('b'));
    // The app reads the list before it ever saves, and the sweep waits for that read.
    filesStorage.getStoredFiles();

    filesStorage.saveStoredFiles([storedFile('f1', 'one')]);
    // Reading the new file's body flushes its scheduled write, so the assertion below sees it.
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'f1')).not.toBeNull();

    expect(bodyKeys(storage)).toEqual([FILE_BODY_PREFIX + 'f1']);
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'orphan_a')).toBeNull();
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'orphan_b')).toBeNull();
  });

  it('keeps the list and every body consistent when the last file goes', () => {
    storage.setStoredItem(SAVED_FILES_STORAGE_KEY, meta('f1', 'one'));
    storage.setStoredItem(FILE_BODY_PREFIX + 'f1', body('one'));

    const left = filesStorage.deleteStoredFile('f1');

    expect(left).toEqual([]);
    expect(bodyKeys(storage)).toEqual([]);
    expect(storage.getStoredItem(SAVED_FILES_STORAGE_KEY)).toBe('[]');
  });
});

describe('when a body cannot be read', () => {
  it('keeps every other file when the first one is unreadable, and keeps saving after it', () => {
    const entry = (id: string, name: string) => ({
      id,
      name,
      createdAt: 1,
      lastModified: 1,
      targetLang: 'ar',
      sourceLang: 'en',
      itemCount: 0,
    });
    storage.setStoredItem(
      SAVED_FILES_STORAGE_KEY,
      JSON.stringify([entry('bad', 'broken'), entry('f2', 'two'), entry('f3', 'three')])
    );
    storage.setStoredItem(FILE_BODY_PREFIX + 'bad', '{ this is not json');
    storage.setStoredItem(FILE_BODY_PREFIX + 'f2', body('two'));
    storage.setStoredItem(FILE_BODY_PREFIX + 'f3', body('three'));

    const files = filesStorage.getStoredFiles();
    expect(files, 'all three entries stay in the list').toHaveLength(3);
    expect(files[0].project, 'the unreadable one has no project to open').toBeUndefined();
    expect(files[1].project, 'the readable files still open').toBeTruthy();
    expect(files[2].project).toBeTruthy();

    // The user adds a file on top of that list, the way the app does.
    filesStorage.upsertStoredFile(storedFile('f4', 'four'));
    // Reading the new body flushes its scheduled write, so the key list below is complete.
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'f4')).not.toBeNull();

    const kept = bodyKeys(storage).sort();
    expect(kept, 'no body may be swept because of the unreadable one').toEqual(
      [
        FILE_BODY_PREFIX + 'bad',
        FILE_BODY_PREFIX + 'f2',
        FILE_BODY_PREFIX + 'f3',
        FILE_BODY_PREFIX + 'f4',
      ].sort()
    );
    expect(storage.getStoredItem(FILE_BODY_PREFIX + 'bad'), 'the unreadable body is left exactly as it was').toBe(
      '{ this is not json'
    );
  });
});

describe('before the store has finished loading', () => {
  it('never sweeps in a session whose first read came too early', () => {
    storageReady = false;
    storage.setStoredItem(SAVED_FILES_STORAGE_KEY, meta('f1', 'one'));
    storage.setStoredItem(FILE_BODY_PREFIX + 'f1', body('one'));
    storage.setStoredItem(FILE_BODY_PREFIX + 'still-loading', body('loading'));

    // The app reads the list while IndexedDB is still loading: that first read decides the session.
    filesStorage.getStoredFiles();
    filesStorage.saveStoredFiles([storedFile('f1', 'one')]);
    expect(bodyKeys(storage), 'nothing may be deleted while the store is still loading').toContain(
      FILE_BODY_PREFIX + 'still-loading'
    );

    // A later read on the settled store must not reopen the door: the list the app holds may still be short.
    storageReady = true;
    filesStorage.getStoredFiles();
    filesStorage.saveStoredFiles([storedFile('f1', 'one')]);
    expect(bodyKeys(storage), 'a later read cannot make an early list safe').toContain(
      FILE_BODY_PREFIX + 'still-loading'
    );
  });
});

describe('picking the file to open', () => {
  it('takes the first file whose body was read and skips the unreadable ones', () => {
    const unreadable = { id: 'bad', name: 'bad' } as StoredXmlFile;
    const readable = storedFile('good', 'good');
    expect(filesStorage.firstReadableFile([unreadable, readable])?.id).toBe('good');
    expect(filesStorage.firstReadableFile([unreadable]), 'nothing left to open').toBeUndefined();
    expect(filesStorage.firstReadableFile([])).toBeUndefined();
  });
});
