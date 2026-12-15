// @vitest-environment jsdom
// Both storage layers can refuse a write (quota, private mode, a blocked origin). The value then lives only in
// memory, so these tests pin the one thing the user must not miss: whether the interface is told about it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type StorageModule = typeof import('./storage');

const PROJECT_KEY = 'android_strings_translator_project_v1';
const RECENTS_KEY = 'android_strings_translator_recents_v1';
const SETTING_KEY = 'app_accent_color';

/**
 * A database that refuses every write, the way a full disk or a private window does, while its reads still
 * work: the store can be read (so initialization succeeds), and the writes are the thing under test.
 */
function refusingDb(): IDBDatabase {
  return {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx: {
        error: Error | null;
        oncomplete: null | (() => void);
        onerror: null | (() => void);
        onabort: null | (() => void);
        objectStore: () => unknown;
      } = { error: null, oncomplete: null, onerror: null, onabort: null, objectStore: () => undefined };
      tx.objectStore = () => ({
        put: () => {
          throw new Error('QuotaExceededError');
        },
        delete: () => {
          throw new Error('QuotaExceededError');
        },
        get: () => {
          const request = { result: undefined as unknown, onsuccess: null as null | (() => void), onerror: null };
          queueMicrotask(() => request.onsuccess?.());
          return request;
        },
        openCursor: () => {
          const request = { result: null as unknown, onsuccess: null as null | (() => void), onerror: null };
          queueMicrotask(() => request.onsuccess?.());
          return request;
        },
      });
      return tx;
    },
  } as unknown as IDBDatabase;
}

/** A database that keeps its values, so a write can succeed there. */
function workingDb(rows: Map<string, unknown>): IDBDatabase {
  return {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx = {
        error: null,
        oncomplete: null as null | (() => void),
        onerror: null,
        onabort: null,
        objectStore: () => ({
          put: (value: unknown, key: string) => {
            rows.set(key, value);
            queueMicrotask(() => tx.oncomplete?.());
          },
          delete: (key: string) => {
            rows.delete(key);
            queueMicrotask(() => tx.oncomplete?.());
          },
          get: (key: string) => {
            const request = { result: rows.get(key), onsuccess: null as null | (() => void), onerror: null };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          },
          openCursor: () => {
            const request = { result: null, onsuccess: null as null | (() => void), onerror: null };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          },
        }),
      };
      return tx;
    },
  } as unknown as IDBDatabase;
}

function installIndexedDb(db: IDBDatabase | null): void {
  const globals = globalThis as { indexedDB?: IDBFactory };
  if (db === null) {
    delete globals.indexedDB;
    return;
  }
  globals.indexedDB = {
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

/** A database that behaves normally until the test asks it to hold writes, so one can stay in flight. */
function holdingDb() {
  let holding = false;
  const held: Array<(ok: boolean) => void> = [];
  const db = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx: {
        error: Error | null;
        oncomplete: null | (() => void);
        onerror: null | (() => void);
        onabort: null | (() => void);
        objectStore: () => unknown;
      } = { error: null, oncomplete: null, onerror: null, onabort: null, objectStore: () => undefined };
      const finish = (ok: boolean): void => {
        if (ok) tx.oncomplete?.();
        else {
          tx.error = new Error('QuotaExceededError');
          tx.onerror?.();
        }
      };
      tx.objectStore = () => ({
        put: () => {
          if (holding) held.push(finish);
          else queueMicrotask(() => finish(true));
        },
        delete: () => queueMicrotask(() => finish(true)),
        get: () => {
          const request = { result: undefined, onsuccess: null as null | (() => void), onerror: null };
          queueMicrotask(() => request.onsuccess?.());
          return request;
        },
        openCursor: () => {
          const request = { result: null, onsuccess: null as null | (() => void), onerror: null };
          queueMicrotask(() => request.onsuccess?.());
          return request;
        },
      });
      return tx;
    },
  } as unknown as IDBDatabase;
  return {
    db,
    held,
    hold: () => {
      holding = true;
    },
  };
}

/** Lets the fire-and-forget writes finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const realSetItem = Storage.prototype.setItem;
const realAddEventListener = window.addEventListener.bind(window);
const unloadHandlers: EventListener[] = [];

/** A fresh copy of the module, so each test starts with no failed keys and no listeners. */
async function freshStorage(db: IDBDatabase | null): Promise<StorageModule> {
  installIndexedDb(db);
  vi.resetModules();
  return await import('./storage');
}

/** localStorage refuses every key under this prefix. Returns the spy. */
function blockLocalStoragePrefix(prefix: string) {
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (key.startsWith(prefix)) throw new Error('QuotaExceededError');
    realSetItem.call(this, key, value);
  });
}

/** localStorage refuses to grow: the key under test throws, everything else still fits. Returns the spy. */
function fullLocalStorage(blockedKey: string) {
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (key === blockedKey) throw new Error('QuotaExceededError');
    realSetItem.call(this, key, value);
  });
}

beforeEach(() => {
  localStorage.clear();
  // Every import of the module adds a beforeunload listener; keep only the current test's.
  vi.spyOn(window, 'addEventListener').mockImplementation((type, handler, options) => {
    if (type === 'beforeunload' && typeof handler === 'function') unloadHandlers.push(handler);
    realAddEventListener(type, handler as EventListener, options);
  });
});

afterEach(() => {
  for (const handler of unloadHandlers.splice(0)) window.removeEventListener('beforeunload', handler);
  vi.restoreAllMocks();
  delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
});

describe('save health', () => {
  it('stays quiet when IndexedDB refuses the write but localStorage takes it', async () => {
    const storage = await freshStorage(refusingDb());
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();

    expect(storage.getSaveHealth()).toBe('ok');
    expect(listener).not.toHaveBeenCalled();
    expect(localStorage.getItem(PROJECT_KEY)).toBe('{"a":1}');
  });

  it('reports a failure once when both layers refuse the write', async () => {
    const storage = await freshStorage(refusingDb());
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();
    fullLocalStorage(PROJECT_KEY);

    for (let i = 0; i < 20; i++) storage.setStoredItem(PROJECT_KEY, `{"edit":${i}}`);
    await settle();

    expect(storage.getSaveHealth()).toBe('failed');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(PROJECT_KEY)).toBeNull();
  });

  it('clears the failure once a write goes through', async () => {
    const storage = await freshStorage(refusingDb());
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();
    const blocked = fullLocalStorage(PROJECT_KEY);

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();
    expect(storage.getSaveHealth()).toBe('failed');

    blocked.mockRestore();
    storage.setStoredItem(PROJECT_KEY, '{"a":2}');
    await settle();

    expect(storage.getSaveHealth()).toBe('ok');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(PROJECT_KEY)).toBe('{"a":2}');
  });

  it('keeps the failure while another key is still failing', async () => {
    const storage = await freshStorage(refusingDb());
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();
    fullLocalStorage(PROJECT_KEY);

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();
    // A small value still fits, so this one succeeds while the project does not.
    storage.setStoredItem(RECENTS_KEY, '[]');
    await settle();

    expect(localStorage.getItem(RECENTS_KEY)).toBe('[]');
    expect(storage.getSaveHealth()).toBe('failed');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not call a lost setting lost work', async () => {
    const storage = await freshStorage(refusingDb());
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();
    fullLocalStorage(SETTING_KEY);

    storage.setStoredItem(SETTING_KEY, '#2563eb');
    await settle();

    expect(storage.getSaveHealth()).toBe('ok');
    expect(listener).not.toHaveBeenCalled();
  });

  it('saves the value on the next flush when storage has room again', async () => {
    const storage = await freshStorage(refusingDb());
    await storage.initStorage();
    const blocked = fullLocalStorage(PROJECT_KEY);

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();
    expect(storage.getSaveHealth()).toBe('failed');

    blocked.mockRestore();
    storage.flushStoredWrites();
    await settle();

    expect(localStorage.getItem(PROJECT_KEY)).toBe('{"a":1}');
    expect(storage.getSaveHealth()).toBe('ok');
  });

  it('forgets a failed key that is deleted instead of saving it again', async () => {
    const storage = await freshStorage(refusingDb());
    await storage.initStorage();
    const blocked = fullLocalStorage(PROJECT_KEY);

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();
    storage.removeStoredItem(PROJECT_KEY);
    expect(storage.getSaveHealth()).toBe('ok');

    blocked.mockRestore();
    storage.flushStoredWrites();
    await settle();

    expect(localStorage.getItem(PROJECT_KEY)).toBeNull();
  });

  it('saves when IndexedDB is the layer that works', async () => {
    const rows = new Map<string, unknown>();
    const storage = await freshStorage(workingDb(rows));
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();

    expect(rows.get(PROJECT_KEY)).toBe('{"a":1}');
    expect(storage.getSaveHealth()).toBe('ok');
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not warn when the value is safe in IndexedDB and localStorage is blocked', async () => {
    const rows = new Map<string, unknown>();
    const storage = await freshStorage(workingDb(rows));
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();
    // A blocked localStorage throws on every call, including the cleanup that follows a successful save.
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();

    expect(rows.get(PROJECT_KEY)).toBe('{"a":1}');
    expect(storage.getSaveHealth()).toBe('ok');
    expect(listener).not.toHaveBeenCalled();
  });

  it('asks before leaving only while the work is unsaved', async () => {
    const storage = await freshStorage(refusingDb());
    await storage.initStorage();

    const healthy = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(healthy);
    expect(healthy.defaultPrevented).toBe(false);

    fullLocalStorage(PROJECT_KEY);
    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();

    const unsaved = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unsaved);
    expect(unsaved.defaultPrevented).toBe(true);
  });

  it('does not let an older write fall back to localStorage after a newer one landed', async () => {
    const { db, held, hold } = holdingDb();
    const storage = await freshStorage(db);
    await storage.initStorage();
    hold();

    storage.setStoredItem(PROJECT_KEY, '{"edit":1}');
    storage.setStoredItem(PROJECT_KEY, '{"edit":2}');
    expect(held).toHaveLength(2);

    // The newest write lands in IndexedDB first.
    held[1](true);
    await settle();
    // The older attempt fails afterwards: it must not write its stale value anywhere.
    held[0](false);
    await settle();

    expect(storage.getSaveHealth()).toBe('ok');
    expect(localStorage.getItem(PROJECT_KEY)).toBeNull();
  });

  it('treats every key that filesStorage writes as work', async () => {
    const keys = await import('./storageKeys');
    expect(keys.isWorkKey(keys.PROJECT_STORAGE_KEY)).toBe(true);
    expect(keys.isWorkKey(keys.SAVED_FILES_STORAGE_KEY)).toBe(true);
    expect(keys.isWorkKey(`${keys.FILE_BODY_PREFIX}f1`)).toBe(true);
    expect(keys.isWorkKey(keys.RECENT_PROJECTS_STORAGE_KEY)).toBe(false);
    expect(keys.isWorkKey(keys.ACTIVE_FILE_STORAGE_KEY)).toBe(false);
  });

  it('does not warn for a key that is not work: a cache, a list, a setting', async () => {
    const storage = await freshStorage(refusingDb());
    const listener = vi.fn();
    storage.subscribeSaveHealth(listener);
    await storage.initStorage();
    fullLocalStorage('translation_cache_v9');

    storage.setStoredItem('translation_cache_v9', '[]');
    storage.setStoredItem('android_strings_translator_recents_v1', '[]');
    storage.setStoredItem('android_strings_active_file_id_v1', 'f1');
    storage.setStoredItem('auto_correct_enabled_v1', 'true');
    await settle();

    expect(storage.getSaveHealth()).toBe('ok');
    expect(listener).not.toHaveBeenCalled();
  });

  it('warns for the saved files and their bodies, which are work', async () => {
    const storage = await freshStorage(refusingDb());
    await storage.initStorage();
    blockLocalStoragePrefix('android_strings_');

    storage.setStoredItem('android_strings_saved_xml_files_v1', '[]');
    await settle();
    expect(storage.getSaveHealth()).toBe('failed');

    storage.removeStoredItem('android_strings_saved_xml_files_v1');
    expect(storage.getSaveHealth()).toBe('ok');

    storage.setStoredItem('android_strings_file_body_v1:abc', '{}');
    await settle();
    expect(storage.getSaveHealth()).toBe('failed');
  });

  it('keeps the answer of the newest write when an older one fails afterwards', async () => {
    const { db, held, hold } = holdingDb();
    const storage = await freshStorage(db);
    await storage.initStorage();
    hold();
    // localStorage refuses the project too, so the older attempt really fails everywhere.
    fullLocalStorage(PROJECT_KEY);

    storage.setStoredItem(PROJECT_KEY, '{"edit":1}');
    storage.setStoredItem(PROJECT_KEY, '{"edit":2}');
    expect(held).toHaveLength(2);

    // The newest write lands first and succeeds.
    held[1](true);
    await settle();
    expect(storage.getSaveHealth()).toBe('ok');

    // The older attempt fails afterwards and must not put the warning back.
    held[0](false);
    await settle();
    expect(storage.getSaveHealth()).toBe('ok');
  });

  it('still tells a healthy subscriber when another one throws', async () => {
    const storage = await freshStorage(refusingDb());
    await storage.initStorage();
    const healthy = vi.fn();
    storage.subscribeSaveHealth(() => {
      throw new Error('boom');
    });
    storage.subscribeSaveHealth(healthy);
    fullLocalStorage(PROJECT_KEY);

    storage.setStoredItem(PROJECT_KEY, '{"a":1}');
    await settle();

    expect(storage.getSaveHealth()).toBe('failed');
    expect(healthy).toHaveBeenCalledTimes(1);
  });
});
