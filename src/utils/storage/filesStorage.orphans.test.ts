// @vitest-environment jsdom
// A body is stored under its own key, next to a small entry in the file list. Deleting the entry has to
// take the body with it, including a body an earlier session left behind: those are what fill the quota
// until saving starts to fail.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredXmlFile } from '../../types';
import { FILE_BODY_PREFIX, SAVED_FILES_STORAGE_KEY } from './storageKeys';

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
  vi.resetModules();
  storage = await import('./storage');
  filesStorage = await import('./filesStorage');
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
