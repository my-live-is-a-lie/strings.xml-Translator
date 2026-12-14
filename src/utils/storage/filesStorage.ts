import { debugIgnored } from '../debug';
import { StoredXmlFile, ResourceItem } from '../../types';
import { getStoredItem, setStoredItem, removeStoredItem, scheduleStoredWrite, listStoredKeys, isStorageInitialized } from './storage';
import { ACTIVE_FILE_STORAGE_KEY, FILE_BODY_PREFIX, SAVED_FILES_STORAGE_KEY } from './storageKeys';

/**
 * Extract app_name string value from resource items if present
 */
export function extractAppNameFromItems(items?: ResourceItem[]): string | undefined {
  if (!items || !Array.isArray(items)) return undefined;

  // Look for exact key name "app_name" or case-insensitive "app_name"
  const item = items.find((i) => i.name && i.name.trim().toLowerCase() === 'app_name');
  if (!item) return undefined;

  if (item.type === 'string') {
    // Prefer source string as the app's original name, or target if source is empty
    const val = (item.source && item.source.trim().length > 0)
      ? item.source.trim()
      : (item.target ? item.target.trim() : '');
    return val.length > 0 ? val : undefined;
  }

  return undefined;
}

/**
 * Checks if current items differ from original imported items in targets or status
 */
export function hasItemsChanged(current: ResourceItem[], original: ResourceItem[]): boolean {
  if (!current || !original) return false;
  if (current.length !== original.length) return true;

  const originalMap = new Map<string, ResourceItem>();
  for (const item of original) {
    originalMap.set(item.id, item);
  }

  for (const currItem of current) {
    const origItem = originalMap.get(currItem.id);
    if (!origItem) return true;

    if (currItem.type !== origItem.type) return true;

    if (currItem.type === 'string' && origItem.type === 'string') {
      if (currItem.target !== origItem.target || currItem.status !== origItem.status) {
        return true;
      }
    } else if (currItem.type === 'plural' && origItem.type === 'plural') {
      if (currItem.status !== origItem.status) return true;
      if (currItem.items.length !== origItem.items.length) return true;
      for (let i = 0; i < currItem.items.length; i++) {
        if (
          currItem.items[i].quantity !== origItem.items[i]?.quantity ||
          currItem.items[i].target !== origItem.items[i]?.target
        ) {
          return true;
        }
      }
    } else if (currItem.type === 'array' && origItem.type === 'array') {
      if (currItem.status !== origItem.status) return true;
      if (currItem.items.length !== origItem.items.length) return true;
      for (let i = 0; i < currItem.items.length; i++) {
        if (
          currItem.items[i].index !== origItem.items[i]?.index ||
          currItem.items[i].target !== origItem.items[i]?.target
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

// Each saved file is split in two: a small metadata entry in the list, and a "body" entry (project,
// original items, raw XML) under its own key. Bodies are rewritten only when they change, so editing one
// file no longer re-serializes every file.
type FileBody = Pick<StoredXmlFile, 'project' | 'originalItems' | 'originalRawXml'>;
const lastSavedBodies = new Map<string, FileBody>();

// Whether the sweep may run at all this session, decided by the FIRST read of the list and never changed
// afterwards. A read before IndexedDB has loaded can come back short, and a read that failed says nothing
// about what is stored; a sweep from either would delete bodies that are not orphans. Later reads cannot
// undo that: the list the app holds may still be the short one it read first.
let sweepSafe: boolean | null = null;

function noteListRead(ok: boolean): void {
  sweepSafe ??= ok && isStorageInitialized();
}

/** The first stored file that can be opened: one whose body was read, so it has a project. */
export function firstReadableFile(files: StoredXmlFile[]): StoredXmlFile | undefined {
  return files.find((f) => f.project);
}

/**
 * Retrieve all saved XML files from local storage
 */
export function getStoredFiles(): StoredXmlFile[] {
  try {
    const raw = getStoredItem(SAVED_FILES_STORAGE_KEY);
    if (!raw) {
      noteListRead(true);
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      noteListRead(false);
      return [];
    }
    const files = parsed.map((entry: Partial<StoredXmlFile>) => {
      // Entries saved by older versions already include their body inline
      let file = entry as StoredXmlFile;
      if (!entry.project) {
        const bodyRaw = entry.id ? getStoredItem(FILE_BODY_PREFIX + entry.id) : null;
        if (bodyRaw) {
          // One body that will not parse must not take the whole list down with it: the entry stays in the
          // list without a project, and its body is left exactly as it is so nothing is lost on the way.
          try {
            const body = JSON.parse(bodyRaw) as FileBody;
            file = { ...entry, ...body } as StoredXmlFile;
            lastSavedBodies.set(entry.id as string, body);
          } catch (err) {
            console.error('A saved file body could not be read; leaving it untouched:', entry.id, err);
          }
        }
      }
      if (!file.appName) {
        const appName = extractAppNameFromItems(file.originalItems) || extractAppNameFromItems(file.project?.items);
        if (appName) return { ...file, appName };
      }
      return file;
    });
    noteListRead(true);
    return files;
  } catch (err) {
    noteListRead(false);
    console.error('Failed to parse stored XML files:', err);
    return [];
  }
}

/**
 * Persist all saved XML files: the list (metadata only), plus the body of each file that changed.
 */
export function saveStoredFiles(files: StoredXmlFile[]): void {
  try {
    const meta = files.map((f) => {
      const { project, originalItems, originalRawXml, ...rest } = f;
      void project;
      void originalItems;
      void originalRawXml;
      return rest;
    });
    scheduleStoredWrite(SAVED_FILES_STORAGE_KEY, () => JSON.stringify(meta));

    const currentIds = new Set<string>();
    for (const f of files) {
      currentIds.add(f.id);
      // A body that could not be read stays as it is: writing now would replace it with an empty one.
      if (!f.project) continue;
      const last = lastSavedBodies.get(f.id);
      if (last && last.project === f.project && last.originalItems === f.originalItems && last.originalRawXml === f.originalRawXml) {
        continue; // unchanged since the last save
      }
      const body: FileBody = { project: f.project, originalItems: f.originalItems, originalRawXml: f.originalRawXml };
      lastSavedBodies.set(f.id, body);
      scheduleStoredWrite(FILE_BODY_PREFIX + f.id, () => JSON.stringify(body));
    }

    // Drop the bodies of files that are gone. The list above only knows the files this session loaded,
    // so the sweep reads the stored keys instead: a file deleted in an earlier session left its body
    // behind, and those bodies are what fills the quota until saving starts to fail.
    // Only after a read on a settled store: a short list from a half-loaded store would look like
    // deletions and take every body with it.
    if (sweepSafe !== true) return;
    for (const key of listStoredKeys(FILE_BODY_PREFIX)) {
      const id = key.slice(FILE_BODY_PREFIX.length);
      if (!currentIds.has(id)) {
        lastSavedBodies.delete(id);
        removeStoredItem(key);
      }
    }
    for (const id of [...lastSavedBodies.keys()]) {
      if (!currentIds.has(id)) lastSavedBodies.delete(id);
    }
  } catch (err) {
    console.error('Failed to persist stored XML files:', err);
  }
}

/**
 * Retrieve the active file ID from storage
 */
export function getActiveFileId(): string | null {
  try {
    return getStoredItem(ACTIVE_FILE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Persist the active file ID to storage
 */
export function setActiveFileId(id: string): void {
  try {
    setStoredItem(ACTIVE_FILE_STORAGE_KEY, id);
  } catch (err) {
    debugIgnored('filesStorage', err);
  }
}

/**
 * Upsert a file into the stored files collection
 */
export function upsertStoredFile(file: StoredXmlFile): StoredXmlFile[] {
  const current = getStoredFiles();
  const existingIndex = current.findIndex((f) => f.id === file.id);

  const fileWithAppName = {
    ...file,
    appName: file.appName || extractAppNameFromItems(file.originalItems) || extractAppNameFromItems(file.project?.items),
  };

  let updated: StoredXmlFile[];
  if (existingIndex >= 0) {
    updated = [...current];
    updated[existingIndex] = fileWithAppName;
  } else {
    updated = [fileWithAppName, ...current];
  }

  saveStoredFiles(updated);
  return updated;
}

/**
 * Delete a file by ID from stored files collection
 */
export function deleteStoredFile(id: string): StoredXmlFile[] {
  const current = getStoredFiles();
  const filtered = current.filter((f) => f.id !== id);
  saveStoredFiles(filtered);
  return filtered;
}

/**
 * Rename a stored file by ID
 */
export function renameStoredFile(id: string, newName: string): StoredXmlFile[] {
  const current = getStoredFiles();
  const updated = current.map((f) => {
    if (f.id === id) {
      if (!f.project) return f; // nothing to rename until its body can be read
      return {
        ...f,
        name: newName,
        project: {
          ...f.project,
          name: newName,
          sourceFileName: newName,
        },
      };
    }
    return f;
  });
  saveStoredFiles(updated);
  return updated;
}

/**
 * Reset a stored file to its original unedited state
 */
export function resetStoredFileToOriginal(id: string): { files: StoredXmlFile[]; resetFile?: StoredXmlFile } {
  const current = getStoredFiles();
  let resetFile: StoredXmlFile | undefined;

  const updated = current.map((f) => {
    if (f.id === id) {
      if (!f.project) return f; // nothing to reset until its body can be read
      const clonedOriginalItems = JSON.parse(JSON.stringify(f.originalItems)) as ResourceItem[];
      resetFile = {
        ...f,
        lastModified: Date.now(),
        project: {
          ...f.project,
          items: clonedOriginalItems,
          lastModified: Date.now(),
        },
        hasUserEdits: false,
      };
      return resetFile;
    }
    return f;
  });

  saveStoredFiles(updated);
  return { files: updated, resetFile };
}
