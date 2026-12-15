import { debugIgnored } from '../debug';
// Persistent storage with three layers:
//  1. An in-memory cache, which is what synchronous getters read.
//  2. IndexedDB, which stores project data (no ~5 MB localStorage limit). Writes are debounced.
//  3. localStorage, only for "app_*" keys that index.html reads before React starts, and as a
//     fallback when IndexedDB is unavailable.
// API keys go through a separate vault: they are encrypted with AES-GCM using a non-extractable key
// kept in IndexedDB, so they are not readable as plain text in storage.
import { TranslationProject } from '../../types';
import { PROJECT_STORAGE_KEY as STORAGE_KEY, RECENT_PROJECTS_STORAGE_KEY as RECENT_PROJECTS_KEY, isWorkKey } from './storageKeys';

const DB_NAME = 'strings_translator_db';
const DB_VERSION = 1;
const KV_STORE = 'kv';
const SECRET_STORE = 'secrets';
const CRYPTO_STORE = 'crypto';
const MASTER_KEY_ID = 'master';
const WRITE_DELAY_MS = 400;
const APP_PREFIX = 'app_';

const memoryStore = new Map<string, string>();
const pendingWrites = new Map<string, { produce: () => string; timer: ReturnType<typeof setTimeout> }>();
const secretCache = new Map<string, string>();
let dbRef: IDBDatabase | null = null;
let initPromise: Promise<void> | null = null;
let masterKeyPromise: Promise<CryptoKey | null> | null = null;
let vaultReady = false;

/**
 * Whether the store has been read yet. Nothing is written until it has.
 *
 * The app renders after a short wait even when IndexedDB is slow, and what it reads in that window can be a
 * short list: the file list it holds is then missing entries it never saw. Writing that list back would drop
 * them, and the next session would take their bodies for orphans and delete them.
 */
export type StorageInitState = 'pending' | 'ready' | 'failed';
let initState: StorageInitState = 'pending';

/** Writes made before the store was readable: the newest value per key, in the order the keys were first written. */
const deferredWrites = new Map<string, { value?: string; remove?: boolean }>();

/**
 * Secrets removed before the store was readable. The removal is applied once it has been read, and the read
 * leaves those keys out, so an API key deleted in that window cannot come back from the stored copy.
 */
const deferredSecretDeletes = new Set<string>();

/** Secrets set before the store was readable: encrypted and written once it has been read. */
const deferredSecrets = new Map<string, string>();

const readyListeners = new Set<() => void>();

/** Told once, when the store has been read and its writes are being applied. */
export function onStorageReady(listener: () => void): () => void {
  if (initState === 'ready') {
    listener();
    return () => undefined;
  }
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

// ---------- IndexedDB helpers ----------

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of [KV_STORE, SECRET_STORE, CRYPTO_STORE]) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPut(store: string, key: string, value: unknown): Promise<void> {
  if (!dbRef) return Promise.reject(new Error('IndexedDB unavailable'));
  return new Promise((resolve, reject) => {
    const tx = dbRef!.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function idbDelete(store: string, key: string): Promise<void> {
  if (!dbRef) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = dbRef!.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  if (!dbRef) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const req = dbRef!.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbGetAllEntries<T>(store: string): Promise<Array<{ key: string; value: T }>> {
  if (!dbRef) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const out: Array<{ key: string; value: T }> = [];
    const req = dbRef!.transaction(store, 'readonly').objectStore(store).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        out.push({ key: String(cursor.key), value: cursor.value as T });
        cursor.continue();
      } else {
        resolve(out);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

// ---------- Initialization ----------

/**
 * Opens IndexedDB, loads saved data into memory, moves legacy localStorage data over, and decrypts API keys.
 * Call once before rendering. Safe to call more than once.
 */
export function initStorage(): Promise<void> {
  if (!initPromise) {
    // One read of the store: opens it, loads what it holds into memory, moves legacy localStorage over and
    // decrypts the API keys.
    const readStore = async (): Promise<void> => {
      dbRef = await openDb();
      if (!dbRef) return; // No IndexedDB at all: localStorage is the store, so there is nothing to read.
      await getMasterKey();

      for (const { key, value } of await idbGetAllEntries<string>(KV_STORE)) {
        // A key removed while the store was being read stays removed: loading it again would undo the removal.
        if (deferredWrites.get(key)?.remove) continue;
        // A value written while the store was being read is newer than the stored one, and stays.
        if (!memoryStore.has(key)) memoryStore.set(key, value);
      }

      // Migrate project data that an older version left in localStorage into IndexedDB
      const legacyKeys: string[] = [];
      try {
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (!key || key.startsWith(APP_PREFIX) || memoryStore.has(key) || deferredWrites.get(key)?.remove) continue;
          const value = window.localStorage.getItem(key);
          if (value !== null) {
            memoryStore.set(key, value);
            legacyKeys.push(key);
          }
        }
      } catch (err) {
        debugIgnored('storage', err);
      }
      for (const key of legacyKeys) void persistKv(key, memoryStore.get(key)!);

      for (const { key, value } of await idbGetAllEntries<{ iv: string; data: string }>(SECRET_STORE)) {
        // Removed in that window, or replaced by a key typed in it: the memory copy is the newer one either way.
        if (deferredSecretDeletes.has(key) || deferredSecrets.has(key)) continue;
        const plain = await decryptSecret(value).catch(() => null);
        if (plain !== null) secretCache.set(key, plain);
      }
    };

    initPromise = (async () => {
      try {
        await readStore();
        initState = 'ready';
      } catch (firstError) {
        // One more attempt before giving up: a database that is briefly blocked or slow often answers the
        // second time, and the alternative is a session that saves nothing.
        try {
          await new Promise((resolve) => setTimeout(resolve, 250));
          dbRef = null;
          await readStore();
          initState = 'ready';
        } catch (secondError) {
          // The store could not be read, so what it holds is unknown: nothing is written over it.
          initState = 'failed';
          console.error('Storage initialization failed; nothing will be written over it:', secondError, firstError);
          updateSaveHealth();
        }
      }
    })().then(async () => {
      // The held writes are applied before this resolves, so anything the app does next (its own migrations,
      // for one) cannot race a stale held value into the same key.
      if (initState === 'ready') await flushDeferredWrites();
    }).catch((err: unknown) => {
      // Applying the held writes must never leave initStorage rejected: the app waits on it to draw, and a
      // rejected promise would take the whole session down over one key that could not be written.
      console.error('Failed to apply the writes held during storage initialization:', err);
    });
  }
  return initPromise;
}

/** True once `initStorage` has read the store. Before that (and after a failed init) nothing is written. */
export function isStorageInitialized(): boolean {
  return initState === 'ready';
}

/** Whether the store is still being read, is readable, or could not be read at all. */
export function getStorageInitState(): StorageInitState {
  return initState;
}

/**
 * Applies the writes that were held while the store was being read, in the order their keys were first
 * written, with the value the key holds now.
 */
async function flushDeferredWrites(): Promise<void> {
  try {
    // The removals go first: a key whose held write throws must not keep a secret the user deleted.
    for (const id of [...deferredSecretDeletes]) {
      deferredSecretDeletes.delete(id);
      await idbDelete(SECRET_STORE, id).catch(() => undefined);
    }
    // Then the keys typed while the store was being read. An id deleted and set again is no longer in the set
    // above, so its new value is the one that lands.
    for (const [id, value] of [...deferredSecrets]) {
      deferredSecrets.delete(id);
      try {
        await idbPut(SECRET_STORE, id, await encryptSecret(value));
      } catch (err) {
        console.error('Failed to store encrypted API key:', err);
      }
    }
    for (const key of [...deferredWrites.keys()]) {
      // Read again inside the loop: a key whose held write was replaced or dropped meanwhile must not be
      // applied from the copy the loop started with.
      const op = deferredWrites.get(key);
      if (!op) continue;
      deferredWrites.delete(key);
      if (op.remove) {
        // A value written after the store became readable is newer than the removal that was held.
        if (memoryStore.has(key)) continue;
        await idbDelete(KV_STORE, key).catch(() => undefined);
        continue;
      }
      // Memory holds what the key is now: the held snapshot is only the fallback for a key that never made
      // it there (a removal, or a value the app replaced before the store was readable).
      const value = memoryStore.get(key) ?? op.value;
      if (value !== undefined) await persistKv(key, value);
    }
  } finally {
    // The listeners run even when a write threw: they are how the app learns the store is readable, and a
    // held list must not stay held because one key could not be written.
    for (const listener of [...readyListeners]) {
      try {
        listener();
      } catch (err) {
        debugIgnored('storage-ready', err);
      }
    }
    readyListeners.clear();
  }
}

// ---------- Save health ----------

/** Whether project data is reaching storage, which the interface shows instead of losing it silently. */
export type SaveHealth = 'ok' | 'failed';

/**
 * Keys whose last write failed everywhere. IndexedDB can refuse a write (quota, private mode, a blocked
 * origin) and so can localStorage; the value then lives only in `memoryStore` and a reload loses it.
 */
const failedKeys = new Set<string>();
const healthListeners = new Set<() => void>();
let saveHealth: SaveHealth = 'ok';

export function getSaveHealth(): SaveHealth {
  return saveHealth;
}

export function subscribeSaveHealth(listener: () => void): () => void {
  healthListeners.add(listener);
  return () => {
    healthListeners.delete(listener);
  };
}

/**
 * One notification per outage: a warning per keystroke would be noise. The state is read from the set of keys
 * that are still failing, so a small write that goes through cannot clear a warning that is still true.
 */
function updateSaveHealth(): void {
  const next: SaveHealth = initState === 'failed' || failedKeys.size > 0 ? 'failed' : 'ok';
  if (next === saveHealth) return;
  saveHealth = next;
  // One listener that throws must not keep the others from hearing the change.
  for (const listener of [...healthListeners]) {
    try {
      listener();
    } catch (err) {
      debugIgnored('storage-health', err);
    }
  }
}

// ---------- Key/value storage ----------

/** The newest write attempt per key, so an older one cannot report over a newer one. */
const writeAttempts = new Map<string, number>();

/** Writes one value to IndexedDB, or to localStorage when IndexedDB is unavailable or refuses it. */
async function persistKv(key: string, value: string): Promise<void> {
  if (initState === 'pending') {
    // The store has not been read yet: keep the newest value and write it once it has been.
    deferredWrites.set(key, { value });
    return;
  }
  if (initState === 'failed') return; // never write over a store that could not be read
  deferredWrites.delete(key); // this write is newer than anything still held for the key
  const isWork = isWorkKey(key);
  // A slow write that fails after a newer write of the same key succeeded must not put the warning back.
  const attempt = (writeAttempts.get(key) ?? 0) + 1;
  writeAttempts.set(key, attempt);
  const settle = (failed: boolean): void => {
    if (!isWork || writeAttempts.get(key) !== attempt) return;
    if (failed) failedKeys.add(key);
    else failedKeys.delete(key);
    updateSaveHealth();
  };

  try {
    if (dbRef) {
      await idbPut(KV_STORE, key, value);
      // The value now lives in IndexedDB; drop the localStorage copy to free quota. Failing to remove it must
      // not count as a failed save: a blocked localStorage says nothing about the copy that was just written.
      if (!key.startsWith(APP_PREFIX)) {
        try {
          window.localStorage?.removeItem(key);
        } catch (err) {
          debugIgnored('storage', err);
        }
      }
      settle(false);
      return;
    }
  } catch (err) {
    console.error(`Failed to persist "${key}" to IndexedDB:`, err);
  }
  // An older attempt must not write over a newer one that has already landed.
  if (writeAttempts.get(key) !== attempt) return;
  try {
    window.localStorage?.setItem(key, value);
    settle(false);
  } catch (err) {
    debugIgnored('storage', err);
    settle(true);
  }
}

/** Re-sends the values whose last write failed, from the copy still in memory. */
function retryFailedWrites(): void {
  for (const key of [...failedKeys]) {
    const value = memoryStore.get(key);
    if (value === undefined) {
      failedKeys.delete(key);
      updateSaveHealth();
      continue;
    }
    void persistKv(key, value);
  }
}

function flushKey(key: string): void {
  const entry = pendingWrites.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingWrites.delete(key);
  try {
    const value = entry.produce();
    memoryStore.set(key, value);
    void persistKv(key, value);
  } catch (err) {
    console.error(`Failed to serialize "${key}":`, err);
  }
}

/**
 * Writes all pending debounced values now, and retries the ones that failed before. Called on page hide so
 * nothing is lost when the tab closes, and again when the tab goes to the background in case storage has room now.
 */
export function flushStoredWrites(): void {
  for (const key of [...pendingWrites.keys()]) flushKey(key);
  retryFailedWrites();
}

/**
 * Schedules a write; `produce` runs only once, after the last call within `delayMs`, so large objects are
 * serialized once per burst of edits instead of on every keystroke.
 */
export function scheduleStoredWrite(key: string, produce: () => string, delayMs = WRITE_DELAY_MS): void {
  const existing = pendingWrites.get(key);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => flushKey(key), delayMs);
  pendingWrites.set(key, { produce, timer });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushStoredWrites);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushStoredWrites();
  });
  // A reload throws away whatever never reached storage, so the browser is asked to confirm first.
  window.addEventListener('beforeunload', (event) => {
    if (saveHealth !== 'failed') return;
    event.preventDefault();
    event.returnValue = '';
  });
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    // In sandboxed cross-origin iframes, accessing window.localStorage throws SecurityError
    const storage = window.localStorage;
    if (!storage) return null;
    const probe = '__ls_probe__';
    storage.setItem(probe, probe);
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

export function getStoredItem(key: string): string | null {
  if (pendingWrites.has(key)) flushKey(key);
  if (memoryStore.has(key)) return memoryStore.get(key) ?? null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const val = window.localStorage.getItem(key);
      if (val !== null) return val;
    }
  } catch (err) {
    debugIgnored('storage', err);
  }
  return null;
}

export function setStoredItem(key: string, value: string): void {
  if (pendingWrites.has(key)) pendingWrites.delete(key);
  memoryStore.set(key, value);
  if (key.startsWith(APP_PREFIX)) {
    try {
      window.localStorage?.setItem(key, value);
    } catch (err) {
      debugIgnored('storage', err);
    }
    return;
  }
  void persistKv(key, value);
}

export function removeStoredItem(key: string): void {
  pendingWrites.delete(key);
  memoryStore.delete(key);
  // A write still in flight for this key is now older than the deletion and must not report.
  writeAttempts.set(key, (writeAttempts.get(key) ?? 0) + 1);
  if (failedKeys.delete(key)) updateSaveHealth();
  try {
    getSafeLocalStorage()?.removeItem(key);
  } catch (err) {
    debugIgnored('storage', err);
  }
  if (initState === 'pending') {
    deferredWrites.set(key, { remove: true });
    return;
  }
  if (initState === 'failed') return;
  void idbDelete(KV_STORE, key).catch(() => undefined);
}

/**
 * Every stored key that starts with the prefix: the ones in memory (filled from IndexedDB at startup)
 * and any left in localStorage. Needed by anything that has to find entries no longer in its own list,
 * such as the bodies of files that were deleted in an earlier session.
 */
export function listStoredKeys(prefix: string): string[] {
  const keys = new Set<string>();
  for (const key of memoryStore.keys()) if (key.startsWith(prefix)) keys.add(key);
  try {
    const ls = getSafeLocalStorage();
    if (ls) {
      for (let i = 0; i < ls.length; i++) {
        const key = ls.key(i);
        if (key && key.startsWith(prefix)) keys.add(key);
      }
    }
  } catch (err) {
    debugIgnored('storage', err);
  }
  return [...keys];
}

// ---------- API key vault (encrypted at rest) ----------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function getMasterKey(): Promise<CryptoKey | null> {
  if (!masterKeyPromise) {
    masterKeyPromise = (async () => {
      if (!globalThis.crypto?.subtle || !dbRef) return null;
      const existing = await idbGet<CryptoKey>(CRYPTO_STORE, MASTER_KEY_ID);
      if (existing) return existing;
      // extractable: false means script can use the key but cannot read its raw bytes
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await idbPut(CRYPTO_STORE, MASTER_KEY_ID, key);
      return key;
    })()
      .then((key) => {
        vaultReady = key !== null;
        return key;
      })
      .catch(() => null);
  }
  return masterKeyPromise;
}

/** True once API keys can be stored encrypted (secure context with IndexedDB, after initStorage). */
export function isSecretVaultReady(): boolean {
  return vaultReady;
}

async function encryptSecret(plain: string): Promise<{ iv: string; data: string }> {
  const key = await getMasterKey();
  if (!key) throw new Error('Encryption unavailable');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return { iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(cipher)) };
}

async function decryptSecret(record: { iv: string; data: string }): Promise<string> {
  const key = await getMasterKey();
  if (!key) throw new Error('Encryption unavailable');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(record.iv) },
    key,
    base64ToBytes(record.data)
  );
  return new TextDecoder().decode(plain);
}

export function getSecret(id: string): string | undefined {
  return secretCache.get(id);
}

export function setSecret(id: string, value: string): void {
  if (secretCache.get(id) === value) return;
  secretCache.set(id, value);
  if (initState === 'pending') {
    // The store is still being read: the value is encrypted and written once it has been. A removal held for
    // the same id is dropped, or the flush would delete the key that was just set.
    deferredSecretDeletes.delete(id);
    deferredSecrets.set(id, value);
    return;
  }
  if (initState === 'failed') return; // never write a key over a store that could not be read
  void (async () => {
    try {
      await idbPut(SECRET_STORE, id, await encryptSecret(value));
    } catch (err) {
      console.error('Failed to store encrypted API key:', err);
    }
  })();
}

export function deleteSecret(id: string): void {
  secretCache.delete(id);
  if (initState === 'pending') {
    // The store is still being read: the delete waits for it, and the read leaves the key out, or the stored
    // copy would put the key back after the user removed it.
    deferredSecrets.delete(id);
    deferredSecretDeletes.add(id);
    return;
  }
  // A removal is the user's intent, so it goes through even when the store could not be read: nothing is
  // written over unknown data, but a key the user asked to delete should not stay.
  void idbDelete(SECRET_STORE, id).catch(() => undefined);
}

// ---------- Clipboard ----------

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    debugIgnored('storage', err);
  }

  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

// ---------- Projects ----------

export function saveCurrentProject(project: TranslationProject): void {
  scheduleStoredWrite(STORAGE_KEY, () => JSON.stringify(project));
  updateRecentProjectsList({
    id: project.id,
    name: project.name,
    sourceFileName: project.sourceFileName,
    targetLang: project.targetLang,
    itemCount: project.items.length,
    lastModified: project.lastModified,
  });
}

export function loadCurrentProject(): TranslationProject | null {
  try {
    const raw = getStoredItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as TranslationProject;
  } catch {
    return null;
  }
}

export function clearCurrentProject(): void {
  pendingWrites.delete(STORAGE_KEY);
  removeStoredItem(STORAGE_KEY);
}

export interface ProjectMetadata {
  id: string;
  name: string;
  sourceFileName: string;
  targetLang: string;
  itemCount: number;
  lastModified: number;
}

export function getRecentProjects(): ProjectMetadata[] {
  try {
    const raw = getStoredItem(RECENT_PROJECTS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as ProjectMetadata[];
  } catch {
    return [];
  }
}

function updateRecentProjectsList(meta: ProjectMetadata): void {
  try {
    const list = getRecentProjects().filter((p) => p.id !== meta.id);
    list.unshift(meta);
    setStoredItem(RECENT_PROJECTS_KEY, JSON.stringify(list.slice(0, 5)));
  } catch (err) {
    debugIgnored('storage', err);
  }
}
