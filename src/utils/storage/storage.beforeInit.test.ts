// @vitest-environment jsdom
// The app draws after a short wait even when IndexedDB is slow, and the file list it reads in that window can
// be a short one. Writing that list back would drop the files it never saw, and the next session would take
// their bodies for orphans and delete them. These tests pin the three ways out: a save made before the store
// is readable is applied after it (merged with what is stored), a short list never overwrites the stored one,
// and a failed init writes nothing at all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredXmlFile } from '../../types';
import { FILE_BODY_PREFIX, SAVED_FILES_STORAGE_KEY } from './storageKeys';

type StorageModule = typeof import('./storage');
type FilesStorageModule = typeof import('./filesStorage');

/** An IndexedDB stub that keeps one map per object store, and can be told to fail every read. */
function memoryDb(failReads = false) {
  const stores = new Map<string, Map<string, unknown>>();
  const storeOf = (name: string): Map<string, unknown> => {
    let store = stores.get(name);
    if (!store) {
      store = new Map();
      stores.set(name, store);
    }
    return store;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    transaction: (name: string) => {
      const rows = storeOf(name);
      const tx: {
        error: Error | null;
        oncomplete: null | (() => void);
        onerror: null | (() => void);
        onabort: null | (() => void);
        objectStore: () => unknown;
      } = { error: null, oncomplete: null, onerror: null, onabort: null, objectStore: () => undefined };
      tx.objectStore = () => ({
        put: (value: unknown, key: string) => {
          rows.set(key, value);
          queueMicrotask(() => tx.oncomplete?.());
        },
        delete: (key: string) => {
          rows.delete(key);
          queueMicrotask(() => tx.oncomplete?.());
        },
        get: (key: string) => {
          // Answers with what is stored, so a later session can find the master key the first one made.
          const request = { result: rows.get(key) as unknown, onsuccess: null as null | (() => void), onerror: null };
          queueMicrotask(() => request.onsuccess?.());
          return request;
        },
        openCursor: () => {
          const request = {
            result: null as unknown,
            onsuccess: null as null | (() => void),
            onerror: null as null | (() => void),
          };
          if (failReads) {
            queueMicrotask(() => request.onerror?.());
            return request;
          }
          const entries = [...rows.entries()];
          let index = 0;
          const step = (): void => {
            if (index >= entries.length) {
              request.result = null;
              request.onsuccess?.();
              return;
            }
            const [key, value] = entries[index++];
            request.result = { key, value, continue: () => queueMicrotask(step) };
            request.onsuccess?.();
          };
          queueMicrotask(step);
          return request;
        },
      });
      return tx;
    },
  } as unknown as IDBDatabase;
  return { db, stores, kv: () => storeOf('kv') };
}

function installIndexedDb(db: IDBDatabase): void {
  (globalThis as { indexedDB?: IDBFactory }).indexedDB = {
    open: () => {
      const request = {
        result: db,
        onsuccess: null as null | (() => void),
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  } as unknown as IDBFactory;
}

/** A fresh copy of both modules, so the store starts unread and no listener survives the previous test. */
async function freshModules(db: IDBDatabase): Promise<{ storage: StorageModule; files: FilesStorageModule }> {
  installIndexedDb(db);
  vi.resetModules();
  const storage = await import('./storage');
  const files = await import('./filesStorage');
  return { storage, files };
}

const fileA: StoredXmlFile = {
  id: 'a',
  name: 'First.xml',
  createdAt: 1,
  lastModified: 1,
  targetLang: 'ar',
  sourceLang: 'en',
  project: { id: 'proj_a', name: 'First', items: [] },
  originalItems: [],
  originalRawXml: '<resources />',
} as unknown as StoredXmlFile;

const fileB: StoredXmlFile = {
  id: 'b',
  name: 'Second.xml',
  createdAt: 2,
  lastModified: 2,
  targetLang: 'ar',
  sourceLang: 'en',
  project: { id: 'proj_b', name: 'Second', items: [] },
  originalItems: [],
  originalRawXml: '<resources />',
} as unknown as StoredXmlFile;

/** The list entry as `saveStoredFiles` writes it: everything but the body. */
const metaOf = (file: StoredXmlFile) => {
  const { project, originalItems, originalRawXml, ...rest } = file;
  void project;
  void originalItems;
  void originalRawXml;
  return rest;
};

const storedIds = (kv: Map<string, unknown>): string[] =>
  JSON.parse(String(kv.get(SAVED_FILES_STORAGE_KEY) ?? '[]')).map((entry: { id: string }) => entry.id);

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  localStorage.clear();
});

describe('saving before the store has been read', () => {
  it('holds the list and applies it after init, merged with what is stored', async () => {
    const { db, kv } = memoryDb();
    kv().set(SAVED_FILES_STORAGE_KEY, JSON.stringify([metaOf(fileA)]));
    kv().set(FILE_BODY_PREFIX + 'a', JSON.stringify({ project: fileA.project, originalItems: [], originalRawXml: '<resources />' }));
    const { storage, files } = await freshModules(db);

    // The store has not been read yet: the app sees no files, and asks to save the one it imported.
    expect(storage.getStorageInitState()).toBe('pending');
    expect(files.getStoredFiles()).toEqual([]);
    files.saveStoredFiles([fileB]);

    // Nothing reached storage while the store was unread.
    expect(storedIds(kv())).toEqual(['a']);
    expect(kv().has(FILE_BODY_PREFIX + 'b')).toBe(false);

    await storage.initStorage();
    storage.flushStoredWrites();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The held list was applied on top of the stored one, and neither file was lost.
    expect(storage.getStorageInitState()).toBe('ready');
    expect(storedIds(kv())).toEqual(['b', 'a']);
    expect(kv().has(FILE_BODY_PREFIX + 'b')).toBe(true);
    expect(kv().has(FILE_BODY_PREFIX + 'a')).toBe(true);
  });

  it('never writes a short list over the stored one', async () => {
    const { db, kv } = memoryDb();
    kv().set(SAVED_FILES_STORAGE_KEY, JSON.stringify([metaOf(fileA)]));
    kv().set(FILE_BODY_PREFIX + 'a', JSON.stringify({ project: fileA.project, originalItems: [], originalRawXml: '<resources />' }));
    const { storage, files } = await freshModules(db);

    // A read that comes back empty, and a save of that empty list: the shape of the bug this guards against.
    files.getStoredFiles();
    files.saveStoredFiles([]);

    await storage.initStorage();
    storage.flushStoredWrites();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(storedIds(kv())).toEqual(['a']);
    expect(kv().has(FILE_BODY_PREFIX + 'a')).toBe(true);
    expect(files.getStoredFiles().map((file) => file.id)).toEqual(['a']);
  });

  it('tells the app once the held list has been applied, and the list it reads then is the merged one', async () => {
    const { db, kv } = memoryDb();
    kv().set(SAVED_FILES_STORAGE_KEY, JSON.stringify([metaOf(fileA)]));
    const { storage, files } = await freshModules(db);
    // What a listener reads at the moment it is called is what the app will hold.
    const seen: string[][] = [];
    files.subscribeStoredFilesReloaded(() => seen.push(files.getStoredFiles().map((file) => file.id).sort()));

    files.saveStoredFiles([fileB]);
    await storage.initStorage();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(seen).toEqual([['a', 'b']]);
    expect(files.getStoredFiles().map((file) => file.id).sort()).toEqual(['a', 'b']);
  });
});

describe('a value written while the store was being read', () => {
  it('is the one that survives, not the stored copy', async () => {
    const { db, kv } = memoryDb();
    kv().set('app_some_setting', 'stored');
    kv().set('android_strings_translator_recents_v1', '["stored"]');
    const { storage } = await freshModules(db);

    storage.setStoredItem('android_strings_translator_recents_v1', '["typed while loading"]');
    await storage.initStorage();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(kv().get('android_strings_translator_recents_v1')).toBe('["typed while loading"]');
    expect(storage.getStoredItem('android_strings_translator_recents_v1')).toBe('["typed while loading"]');
  });
});

describe('when init resolves', () => {
  it('has already applied the held writes, so a write made right after it cannot be overtaken', async () => {
    const { db, kv } = memoryDb();
    kv().set('android_strings_translator_recents_v1', '["stored"]');
    const { storage } = await freshModules(db);

    storage.setStoredItem('android_strings_translator_recents_v1', '["held while loading"]');
    await storage.initStorage();

    // No timer, no extra tick: the held write is in the store the moment init resolves.
    expect(kv().get('android_strings_translator_recents_v1')).toBe('["held while loading"]');
  });
});

describe('when the first read fails', () => {
  it('tries once more before giving up', async () => {
    let reads = 0;
    const { db, kv } = memoryDb();
    kv().set(SAVED_FILES_STORAGE_KEY, JSON.stringify([metaOf(fileA)]));
    // The first read of the store fails, the second answers normally.
    const flaky = new Proxy(db, {
      get(target, prop) {
        if (prop !== 'transaction') return Reflect.get(target, prop);
        return (name: string) => {
          const tx = (target as unknown as { transaction: (n: string) => unknown }).transaction(name);
          if (name !== 'kv') return tx;
          const store = (tx as { objectStore: () => Record<string, unknown> }).objectStore;
          return {
            ...(tx as object),
            objectStore: () => {
              const real = store.call(tx) as Record<string, unknown>;
              return {
                ...real,
                openCursor: () => {
                  reads += 1;
                  if (reads === 1) {
                    const request = { result: null, onsuccess: null as null | (() => void), onerror: null as null | (() => void) };
                    queueMicrotask(() => request.onerror?.());
                    return request;
                  }
                  return (real.openCursor as () => unknown)();
                },
              };
            },
          };
        };
      },
    });
    const { storage, files } = await freshModules(flaky);

    await storage.initStorage();

    expect(storage.getStorageInitState()).toBe('ready');
    expect(storage.getSaveHealth()).toBe('ok');
    expect(files.getStoredFiles().map((file) => file.id)).toEqual(['a']);
  });
});

describe('when init fails', () => {
  it('writes nothing over the store and says the work is not being saved', async () => {
    const { db, kv } = memoryDb(true); // every read fails
    kv().set(SAVED_FILES_STORAGE_KEY, JSON.stringify([metaOf(fileA)]));
    const { storage, files } = await freshModules(db);

    await storage.initStorage();
    expect(storage.getStorageInitState()).toBe('failed');
    expect(storage.getSaveHealth()).toBe('failed');

    files.saveStoredFiles([fileB]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The store still holds exactly what it held, and no body was written over it.
    expect(storedIds(kv())).toEqual(['a']);
    expect(kv().has(FILE_BODY_PREFIX + 'b')).toBe(false);
  });
});

describe('a key removed before the store was read', () => {
  it('stays removed once the store has been read', async () => {
    const { db, kv } = memoryDb();
    kv().set('android_strings_translator_recents_v1', '["stored"]');
    const { storage } = await freshModules(db);

    // The store has not been read yet, and the key is deleted in that window.
    storage.removeStoredItem('android_strings_translator_recents_v1');
    await storage.initStorage();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Reading the store must not put the deleted key back, in memory or on disk.
    expect(kv().has('android_strings_translator_recents_v1')).toBe(false);
    expect(storage.getStoredItem('android_strings_translator_recents_v1')).toBeNull();
  });

  it('does not bring back an API key removed in that window', async () => {
    const { db, stores } = memoryDb();
    const secrets = new Map<string, unknown>();
    stores.set('secrets', secrets);
    secrets.set('provider_key', { iv: 'stored-iv', data: 'stored-data' });
    const { storage } = await freshModules(db);

    storage.deleteSecret('provider_key');
    await storage.initStorage();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(secrets.has('provider_key')).toBe(false);
    expect(storage.getSecret('provider_key')).toBeUndefined();
  });
});

describe('an API key deleted and set again before the store was read', () => {
  it('keeps the new value, not the deletion', async () => {
    const { db, stores } = memoryDb();
    const secrets = new Map<string, unknown>();
    stores.set('secrets', secrets);
    secrets.set('provider_key', { iv: 'stored-iv', data: 'stored-data' });
    const { storage } = await freshModules(db);

    const before = secrets.get('provider_key');
    storage.deleteSecret('provider_key');
    storage.setSecret('provider_key', 'NEW-KEY');
    await storage.initStorage();
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(storage.getSecret('provider_key')).toBe('NEW-KEY');
    // The row in the store is a new one, not the copy that was there before.
    expect(secrets.get('provider_key')).toBeDefined();
    expect(secrets.get('provider_key')).not.toBe(before);

    // A third session reading the store finds the typed key: it really is the stored one, not just memory.
    const third = await freshModules(db);
    await third.storage.initStorage();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(third.storage.getSecret('provider_key')).toBe('NEW-KEY');
  });

  it('does not let the read decrypt a key that was deleted in that window', async () => {
    const { db, stores } = memoryDb();
    const secrets = new Map<string, unknown>();
    stores.set('secrets', secrets);
    // A real session first, so the store holds a genuinely encrypted key and the master key it needs.
    const first = await freshModules(db);
    await first.storage.initStorage();
    first.storage.setSecret('provider_key', 'SECRET-123');
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(secrets.has('provider_key')).toBe(true);

    // A second session over the same store, deleting the key while the store is still being read.
    const second = await freshModules(db);
    second.storage.deleteSecret('provider_key');
    await second.storage.initStorage();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(second.storage.getSecret('provider_key')).toBeUndefined();
    expect(secrets.has('provider_key')).toBe(false);
  });
});

describe('when init fails', () => {
  it('does not write a key over the store, but still deletes one the user removed', async () => {
    const { db, stores } = memoryDb(true); // every read fails
    const secrets = new Map<string, unknown>();
    stores.set('secrets', secrets);
    secrets.set('provider_key', { iv: 'stored-iv', data: 'stored-data' });
    secrets.set('other_key', { iv: 'stored-iv', data: 'stored-data' });
    const { storage } = await freshModules(db);

    await storage.initStorage();
    expect(storage.getStorageInitState()).toBe('failed');

    storage.setSecret('typed_after_failure', 'TYPED');
    storage.deleteSecret('other_key');
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Nothing is written over a store that could not be read, so the typed key stays in memory only.
    expect(secrets.has('typed_after_failure')).toBe(false);
    expect(storage.getSecret('typed_after_failure')).toBe('TYPED');
    // A removal is the user's intent, so it goes through.
    expect(secrets.has('other_key')).toBe(false);
    // And the key that was already there is untouched.
    expect(secrets.has('provider_key')).toBe(true);
  });
});
