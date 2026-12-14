// @vitest-environment jsdom
// Both storage layers can refuse a write (quota, private mode, a blocked origin). The value then lives only in
// memory, so these tests pin the one thing the user must not miss: whether the interface is told about it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type StorageModule = typeof import('./storage');

const PROJECT_KEY = 'android_strings_translator_project_v1';
const RECENTS_KEY = 'android_strings_translator_recents_v1';
const SETTING_KEY = 'app_accent_color';

/** A database that refuses every write, the way a full disk or a private window does. */
function refusingDb(): IDBDatabase {
  return {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      throw new Error('QuotaExceededError');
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

/** localStorage refuses to grow: the key under test throws, everything else still fits. */
function fullLocalStorage(blockedKey: string): void {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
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
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === PROJECT_KEY) throw new Error('QuotaExceededError');
      realSetItem.call(this, key, value);
    });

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
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === PROJECT_KEY) throw new Error('QuotaExceededError');
      realSetItem.call(this, key, value);
    });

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
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === PROJECT_KEY) throw new Error('QuotaExceededError');
      realSetItem.call(this, key, value);
    });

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
});
