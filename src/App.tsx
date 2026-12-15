import { findCustomLanguage, isRtlLanguageCode, setActiveLanguage } from './i18n/i18n';
import { upcomingUntranslated } from './utils/translation/suggestPrefetch';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Header } from './components/Header';
import { applyAppTheme, getInitialAppTheme, AppTheme } from './utils/ui/theme';
import { applyAppDirection } from './utils/editor/direction';
import { StringList } from './components/StringList';
import { StorageWarning } from './components/StorageWarning';
import { EngineLoadWarning } from './components/EngineLoadWarning';
import { backupXml } from './utils/xml/backup';
import { isLockedItem } from './utils/items/translatable';
import { saveToDevice } from './utils/storage/saveFile';
import { exportXmlName } from './utils/language/multiLang';
import { DialogSheetHandles } from './components/DialogSheetHandles';
import { Deferred, lazyScreen } from './components/Deferred';
import { useEverOpened } from './hooks/useEverOpened';
import { StringsListDrawer } from './components/StringsListDrawer';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { UsagePanel } from './components/UsagePanel';
import {
  EditorState,
  HistorySnapshot,
  MAX_HISTORY_STEPS,
  bulkUpdate,
  dropPreviousSourceWhenSaved,
  changeLanguage,
  saveLanguages,
  updateSource,
} from './utils/editor/editorState';
import { QuickFilterButton, QuickFilterBar } from './components/QuickFilters';
import { SplitDivider } from './components/SplitDivider';
import { useLandscapePhone, useHideStatusBar, useSplitState, useTextFieldFocused, useKeyboardCollapse, useSourceWindow } from './hooks/useLandscapeSplit';
import { getPredictiveWordsEnabled, setPredictiveWordsEnabled } from './utils/editor/wordPredictor';
import { getAutoCorrectEnabled, setAutoCorrectEnabled } from './utils/storage/autoCorrectSetting';
import { applyQuickSnapshot, resetQuickSnapshot, showOnlyNewStrings, useQuickFilters } from './utils/qa/quickFilters';
import { TranslationProject, ResourceItem, FilterStatus, SourceFilter, StoredXmlFile } from './types';
import { parseAndroidXml, mergeTargetXml, normalizePluralsForLanguage } from './utils/xmlParser';
import { SUPPORTED_LANGUAGES } from './utils/language/languages';
import { SAMPLE_ANDROID_STRINGS_XML, SAMPLE_TARGET_ARABIC_XML } from './utils/xml/sampleData';
import { saveCurrentProject, loadCurrentProject, getStoredItem, setStoredItem } from './utils/storage/storage';
import { getLastSelectedId, saveLastSelectedId } from './utils/editor/lastPosition';
import { useMediaQuery } from './hooks/useMediaQuery';
import { computeGroups, orderItems, startingId, untranslatedForNav } from './utils/qa/stringOrder';
import {
  getStoredFiles,
  saveStoredFiles,
  getActiveFileId,
  setActiveFileId,
  hasItemsChanged,
  deleteStoredFile,
  renameStoredFile,
  resetStoredFileToOriginal,
  extractAppNameFromItems,
  firstReadableFile,
  subscribeStoredFilesReloaded,
} from './utils/storage/filesStorage';
import {
  getAutoTranslateEnabled,
  setAutoTranslateEnabled,
  setActiveSourceLang,
} from './utils/translation/translator';
import { Menu } from 'lucide-react';
import { useT } from './i18n/i18n';

// Screens that are not needed for the first paint: the editor draws a string only once a project is open,
// the table view only when it is picked, and the dialogs only after a click. Each one loads on demand
// instead of sitting in the startup bundle, and keeps its own boundary so a chunk that is still loading
// never replaces the rest of the screen (the app shell, the strings list, the header). The dialogs are
// also kept out of the tree until they are first opened (useEverOpened), because a lazy component starts
// its import as soon as it renders, even while it renders nothing.
const TranslationEditor = lazyScreen(() => import('./components/TranslationEditor').then((m) => ({ default: m.TranslationEditor })));
const TableView = lazyScreen(() => import('./components/TableView').then((m) => ({ default: m.TableView })));
const ImportModal = lazyScreen(() => import('./components/ImportModal').then((m) => ({ default: m.ImportModal })));
const FilesModal = lazyScreen(() => import('./components/FilesModal').then((m) => ({ default: m.FilesModal })));
const ExportModal = lazyScreen(() => import('./components/ExportModal').then((m) => ({ default: m.ExportModal })));
const MultiLanguageModal = lazyScreen(() => import('./components/MultiLanguageModal').then((m) => ({ default: m.MultiLanguageModal })));
const UpdateSourceModal = lazyScreen(() => import('./components/UpdateSourceModal').then((m) => ({ default: m.UpdateSourceModal })));
const ShortcutsModal = lazyScreen(() => import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })));
const LanguageSelectorModal = lazyScreen(() => import('./components/LanguageSelectorModal').then((m) => ({ default: m.LanguageSelectorModal })));

const TYPING_COALESCE_MS = 700;

function repairSavedProjectItems(items: ResourceItem[], targetLang: string): ResourceItem[] {
  const normalized = normalizePluralsForLanguage(items, targetLang);
  const multilineRealNewlineKeys = new Set([
    'import_youtube_instructions',
    'remove_watched_popup_warning',
    'feed_use_dedicated_fetch_method_help_text_new',
    'no_appropriate_file_manager_message',
    'no_appropriate_file_manager_message_android_10',
  ]);

  return normalized.map((item) => {
    const defaultSource =
      item.status !== 'untranslated' ? item.translationSource || ('manual' as const) : undefined;
    if (item.type !== 'string') {
      return {
        ...item,
        translationSource: defaultSource,
      };
    }
    let { source } = item;
    const target = item.target;

    // Restore exact original source syntax if project was imported under older parser
    if (item.name === 'info_labels' && !source.includes('\\\\n')) {
      source = source.replace(/(?<!\\)\\n/g, '\\\\n');
    }
    if (item.name === 'app_description_new' && !source.endsWith(' ')) {
      source = source + ' ';
    }
    if (item.name === 'top_bottom_bullet_comments_duration_summary' && !source.endsWith(' ')) {
      source = source + ' ';
    }
    if (item.name === 'need_login_hint' && !source.startsWith(' ')) {
      source = ' ' + source;
    }
    if (
      item.name === 'preferred_player_fetcher_notification_message' &&
      !source.startsWith('"')
    ) {
      source = `"${source.replace(/^\\?"|\\?"$/g, '')}"`;
    }
    if (multilineRealNewlineKeys.has(item.name) && !/\r?\n\\n/.test(source)) {
      source = source
        .replace(/\\n\\n\\n\\n/g, '\n\\n\n\\n')
        .replace(/\\n\\n/g, '\n\\n');
      if (!/\r?\n\\n/.test(source)) {
        source = source.replace(/\\n/g, '\n\\n');
      }
    }

    return {
      ...item,
      source,
      target,
      translationSource: defaultSource,
    };
  });
}

/** The sample project follows the device language: Arabic devices get the Arabic sample (pre-translated), others
 *  get the same source file to translate into their own language (Spanish when theirs is not supported). */
function createDefaultProject(): TranslationProject {
  const { items, resourcesAttributes, indentStyle, itemIndentStyle } = parseAndroidXml(SAMPLE_ANDROID_STRINGS_XML);
  const device = (typeof navigator !== 'undefined' ? (navigator.languages?.[0] ?? navigator.language ?? '') : '').toLowerCase();
  const isArabicDevice = /^ar\b/.test(device);
  let targetLang = 'ar';
  let targetLocaleName = 'العربية';
  let sampleItems = items;
  if (isArabicDevice) {
    // Pre-merge with Arabic sample (including all 6 Arabic plural forms: zero, one, two, few, many, other)
    sampleItems = mergeTargetXml(items, SAMPLE_TARGET_ARABIC_XML, 'ar').updatedItems;
  } else {
    const match =
      SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === device.replace('-', '-r')) ||
      SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === device.split('-')[0]);
    const picked = match && match.code !== 'en' && match.code !== 'ar' ? match : SUPPORTED_LANGUAGES.find((l) => l.code === 'es');
    if (picked) {
      targetLang = picked.code;
      targetLocaleName = picked.nativeName;
    }
  }

  return {
    id: 'sample_project_1',
    name: 'XML Translator',
    sourceFileName: 'strings.xml',
    sourceLang: 'en',
    targetLang,
    targetLocaleName,
    items: sampleItems,
    rawSourceXml: SAMPLE_ANDROID_STRINGS_XML,
    resourcesAttributes,
    indentStyle,
    itemIndentStyle,
    lastModified: Date.now(),
  };
}

export default function App() {
  const { t } = useT();
  const [storedFiles, setStoredFiles] = useState<StoredXmlFile[]>(() => getStoredFiles());
  const [isFilesModalOpen, setIsFilesModalOpen] = useState(false);

  const [editorState, setEditorState] = useState<EditorState>(() => {
    const initialStored = getStoredFiles();
    const savedActiveId = getActiveFileId();
    let initialProject: TranslationProject;
    let initialActiveFile: StoredXmlFile | undefined;

    // A file whose body could not be read stays in the list but cannot be opened, so it is skipped here.
    const readableFiles = initialStored.filter((f) => f.project);
    if (readableFiles.length > 0) {
      initialActiveFile = readableFiles.find((f) => f.id === savedActiveId) || readableFiles[0];
      initialProject = initialActiveFile.project;
    } else {
      try {
        const saved = loadCurrentProject();
        initialProject =
          saved && Array.isArray(saved.items) && saved.items.length > 0
            ? {
                ...saved,
                name: saved.name === 'OmniTask Android' ? 'XML Translator' : saved.name,
                items: repairSavedProjectItems(saved.items, saved.targetLang || 'ar'),
              }
            : createDefaultProject();
      } catch {
        initialProject = createDefaultProject();
      }
    }

    // A fresh start opens on the first string that still needs work (untranslated, then needs review), else the first one
    const initialSelectedId = startingId(initialProject.items);

    return {
      project: initialProject,
      selectedId: initialSelectedId,
      past: [],
      future: [],
    };
  });

  const { project, selectedId, past, future } = editorState;

  // Track original unedited state of the active file for reset & edit detection
  const originalFileStateRef = useRef<{ fileId: string; rawXml?: string; items: ResourceItem[] }>({
    fileId: project.id,
    rawXml: project.rawSourceXml,
    items: structuredClone(project.items),
  });

  // Keep originalFileStateRef synchronized with current project when project.id changes
  useEffect(() => {
    if (originalFileStateRef.current.fileId !== project.id) {
      const stored = getStoredFiles().find((f) => f.id === project.id);
      if (stored) {
        originalFileStateRef.current = {
          fileId: stored.id,
          rawXml: stored.originalRawXml,
          items: structuredClone(stored.originalItems),
        };
      } else {
        originalFileStateRef.current = {
          fileId: project.id,
          rawXml: project.rawSourceXml,
          items: structuredClone(project.items),
        };
      }
    }
  }, [project.id, project.rawSourceXml, project.items]);

  // Track last typing edit metadata for smart coalescing of continuous keystrokes
  const lastEditRef = useRef<{ itemId: string; timestamp: number }>({
    itemId: '',
    timestamp: 0,
  });

  const setSelectedId = useCallback((id: string) => {
    lastEditRef.current = { itemId: '', timestamp: 0 };
    setEditorState((prev) => ({
      ...prev,
      selectedId: id,
    }));
  }, []);

  // Remember which string the project is on, so reopening the app continues from there
  useEffect(() => {
    saveLastSelectedId(project.id, selectedId);
  }, [project.id, selectedId]);

  const [activeView, setActiveView] = useState<'editor' | 'table'>('editor');
  const [searchQuery, setSearchQuery] = useState('');
  // Status / source filters live in the shared quick-filter state (remembered across restarts there)
  const filterStatus: FilterStatus = 'all';
  const sourceFilter: SourceFilter = 'all';
  const setFilterStatus = useCallback((_v: FilterStatus) => {}, []);
  const setSourceFilter = useCallback((_v: SourceFilter) => {}, []);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isMultiLangOpen, setIsMultiLangOpen] = useState(false);
  const openMultiLang = useCallback(() => setIsMultiLangOpen(true), []);
  const closeMultiLang = useCallback(() => setIsMultiLangOpen(false), []);
  const [isUpdateSourceOpen, setIsUpdateSourceOpen] = useState(false);
  const openUpdateSource = useCallback(() => setIsUpdateSourceOpen(true), []);
  const closeUpdateSource = useCallback(() => setIsUpdateSourceOpen(false), []);
  const openShortcuts = useCallback(() => setIsShortcutsOpen(true), []);
  const closeShortcuts = useCallback(() => setIsShortcutsOpen(false), []);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [uiLang, setUiLangState] = useState<string>(() => {
    const saved = getStoredItem('app_ui_language');
    // First visit: follow the device language (Arabic only for Arabic devices, English for everyone else)
    const deviceLang = typeof navigator !== 'undefined' ? (navigator.languages?.[0] ?? navigator.language ?? '') : '';
    const fallback = /^ar\b/i.test(deviceLang) ? 'ar' : 'en';
    const code = saved === 'en' || saved === 'ar' || (saved && findCustomLanguage(saved)) ? (saved as string) : fallback;
    setActiveLanguage(code);
    return code;
  });
  const setAppLang = useCallback((code: string) => {
    setActiveLanguage(code);
    setUiLangState(code);
  }, []);
  // Layout language: right-to-left interface languages use the Arabic layout, the others the English one
  const appLang: 'ar' | 'en' = isRtlLanguageCode(uiLang) ? 'ar' : 'en';
  const [appTheme, setAppTheme] = useState<AppTheme>(() => getInitialAppTheme());

  useEffect(() => {
    applyAppTheme(appTheme);
  }, [appTheme]);

  const [autoTranslate, setAutoTranslate] = useState<boolean>(() => getAutoTranslateEnabled());
  const [predictiveWords, setPredictiveWords] = useState<boolean>(() => getPredictiveWordsEnabled());
  const [autoCorrect, setAutoCorrect] = useState<boolean>(() => getAutoCorrectEnabled());
  // Landscape phone: split screen (info half / writing half) with the status bar hidden
  const landscape = useLandscapePhone();
  useHideStatusBar(landscape);
  const typing = useTextFieldFocused();
  const split = useSplitState();
  const [bottomEl, setBottomEl] = useState<HTMLElement | null>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const handleToggleAutoCorrect = useCallback((enabled: boolean) => {
    setAutoCorrect(enabled);
    setAutoCorrectEnabled(enabled);
  }, []);
  const handleTogglePredictiveWords = useCallback((enabled: boolean) => {
    setPredictiveWords(enabled);
    setPredictiveWordsEnabled(enabled);
  }, []);

  const handleToggleAutoTranslate = useCallback((enabled: boolean) => {
    setAutoTranslate(enabled);
    setAutoTranslateEnabled(enabled);
  }, []);

  useEffect(() => {
    setStoredItem('app_ui_language', uiLang);
    // Mirror the whole layout for right-to-left interface languages (Arabic).
    applyAppDirection(appLang);
  }, [appLang, uiLang]);

  // Auto-save project locally on change and sync to stored files if modified
  // Saved-file bookkeeping runs after edits settle (300 ms), not on every keystroke.
  // State is computed from a ref and side effects run outside the state updater, so React's
  // StrictMode double-invocation cannot repeat writes or corrupt state.
  const storedFilesRef = useRef(storedFiles);
  useEffect(() => {
    storedFilesRef.current = storedFiles;
  }, [storedFiles]);

  // The store can finish loading after the app has drawn, and the list read then was a short one. Once the
  // store is readable the held save has been merged into it, so the list is re-read here instead of being
  // written back short on the next edit.
  useEffect(
    () =>
      subscribeStoredFilesReloaded(() => {
        const fresh = getStoredFiles();
        storedFilesRef.current = fresh;
        setStoredFiles(fresh);
      }),
    [],
  );

  useEffect(() => {
    saveCurrentProject(project);

    const timer = setTimeout(() => {
      const prev = storedFilesRef.current;
      const existingIndex = prev.findIndex((f) => f.id === project.id);

      // Check if user has made any changes compared to original imported file
      const origItems = originalFileStateRef.current.fileId === project.id
        ? originalFileStateRef.current.items
        : [];
      const hasChanges = origItems.length > 0 && hasItemsChanged(project.items, origItems);

      let next: StoredXmlFile[] | null = null;
      if (hasChanges) {
        const baseOrigItems = origItems;
        const existingAppName = existingIndex >= 0 ? prev[existingIndex].appName : undefined;
        const detectedAppName = existingAppName || extractAppNameFromItems(baseOrigItems) || extractAppNameFromItems(project.items);
        const updatedFile: StoredXmlFile = {
          id: project.id,
          // The typed project name is the file's name in the files window, so it is written once
          // and every later export is named after it without retyping.
          name: project.name || project.sourceFileName || 'strings.xml',
          appName: detectedAppName,
          importedAt: existingIndex >= 0 ? prev[existingIndex].importedAt : Date.now(),
          lastModified: Date.now(),
          originalRawXml: originalFileStateRef.current.rawXml,
          originalItems: baseOrigItems,
          project: project,
          hasUserEdits: true,
        };
        next = existingIndex >= 0
          ? prev.map((f, i) => (i === existingIndex ? updatedFile : f))
          : [updatedFile, ...prev];
        setActiveFileId(project.id);
      } else if (existingIndex >= 0) {
        // Already saved: keep its project in sync
        const curr = prev[existingIndex];
        const appName = curr.appName || extractAppNameFromItems(curr.originalItems) || extractAppNameFromItems(project.items);
        next = prev.map((f, i) =>
          i === existingIndex ? { ...curr, appName, project: project, lastModified: Date.now() } : f
        );
      }

      if (next) {
        saveStoredFiles(next);
        storedFilesRef.current = next;
        setStoredFiles(next);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [project]);

  // If selectedId is invalid, default to first item
  if (project.items.length > 0 && !project.items.some((i) => i.id === selectedId)) {
    // Own-state update during render (React re-renders once with the corrected selection)
    const firstEditable =
      project.items.find((i) => !isLockedItem(i))?.id ?? project.items[0]?.id ?? selectedId;
    setEditorState((prev) => ({ ...prev, selectedId: firstEditable }));
  }

  // Current item and index
  const currentIndex = useMemo(() => {
    return project.items.findIndex((i) => i.id === selectedId);
  }, [project.items, selectedId]);

  const currentItem = project.items[currentIndex] || project.items[0];

  // Update translation of an item with Undo/Redo history tracking
  const handleUpdateTranslation = useCallback(
    (editedItem: ResourceItem, options?: { undoDeletesText?: boolean }) => {
      const now = Date.now();
      const updatedItem = dropPreviousSourceWhenSaved(editedItem);

      setEditorState((curr) => {
        const oldItem = curr.project.items.find((i) => i.id === updatedItem.id);
        if (!oldItem) {
          return curr;
        }
        if (!options?.undoDeletesText && JSON.stringify(oldItem) === JSON.stringify(updatedItem)) {
          return curr;
        }

        // Check if this is a rapid single-character typing edit on the same string
        let isRapidSingleCharEdit = false;
        if (
          !options?.undoDeletesText &&
          oldItem.type === 'string' &&
          updatedItem.type === 'string' &&
          curr.past.length > 0 &&
          lastEditRef.current.itemId === updatedItem.id &&
          now - lastEditRef.current.timestamp < TYPING_COALESCE_MS
        ) {
          const lenDiff = Math.abs(oldItem.target.length - updatedItem.target.length);
          const notCleared = updatedItem.target.length > 0;
          if (lenDiff <= 1 && notCleared) {
            isRapidSingleCharEdit = true;
          }
        }

        let nextPast = curr.past;
        if (!isRapidSingleCharEdit) {
          const snapshotItems = options?.undoDeletesText
            ? curr.project.items.map((item) => {
                if (item.id !== updatedItem.id) return item;
                if (item.type === 'string') {
                  return {
                    ...item,
                    target: '',
                    status: 'untranslated' as const,
                    translationSource: undefined,
                  };
                }
                if (item.type === 'plural') {
                  return {
                    ...item,
                    items: item.items.map((pi) => ({ ...pi, target: '' })),
                    status: 'untranslated' as const,
                    translationSource: undefined,
                  };
                }
                if (item.type === 'array') {
                  return {
                    ...item,
                    items: item.items.map((ai) => ({ ...ai, target: '' })),
                    status: 'untranslated' as const,
                    translationSource: undefined,
                  };
                }
                return item;
              })
            : curr.project.items;

          const snapshot: HistorySnapshot = {
            items: snapshotItems,
            targetLang: curr.project.targetLang,
            targetLocaleName: curr.project.targetLocaleName,
            translationsByLang: curr.project.translationsByLang,
            selectedId: curr.selectedId,
          };
          nextPast = [...curr.past.slice(-(MAX_HISTORY_STEPS - 1)), snapshot];
        }

        // Record typing metadata only for single-character typing edits
        if (
          !options?.undoDeletesText &&
          oldItem.type === 'string' &&
          updatedItem.type === 'string' &&
          Math.abs(oldItem.target.length - updatedItem.target.length) <= 1 &&
          updatedItem.target.length > 0
        ) {
          lastEditRef.current = { itemId: updatedItem.id, timestamp: now };
        } else {
          lastEditRef.current = { itemId: '', timestamp: 0 };
        }

        const newItems = curr.project.items.map((item) =>
          item.id === updatedItem.id ? updatedItem : item
        );

        return {
          ...curr,
          project: {
            ...curr.project,
            items: newItems,
            lastModified: now,
          },
          past: nextPast,
          future: [],
        };
      });
    },
    []
  );

  // Undo last translation change
  const handleUndo = useCallback(() => {
    lastEditRef.current = { itemId: '', timestamp: 0 };
    setEditorState((curr) => {
      if (curr.past.length === 0) return curr;

      const previous = curr.past[curr.past.length - 1];
      const nextPast = curr.past.slice(0, -1);

      const currentSnapshot: HistorySnapshot = {
        items: curr.project.items,
        targetLang: curr.project.targetLang,
        targetLocaleName: curr.project.targetLocaleName,
        translationsByLang: curr.project.translationsByLang,
        selectedId: curr.selectedId,
      };

      return {
        project: {
          ...curr.project,
          items: previous.items,
          targetLang: previous.targetLang,
          targetLocaleName: previous.targetLocaleName ?? curr.project.targetLocaleName,
          translationsByLang: previous.translationsByLang,
          lastModified: Date.now(),
        },
        selectedId: previous.selectedId,
        past: nextPast,
        future: [...curr.future, currentSnapshot],
      };
    });
  }, []);

  // Redo previously undone translation change
  const handleRedo = useCallback(() => {
    lastEditRef.current = { itemId: '', timestamp: 0 };
    setEditorState((curr) => {
      if (curr.future.length === 0) return curr;

      const next = curr.future[curr.future.length - 1];
      const nextFuture = curr.future.slice(0, -1);

      const currentSnapshot: HistorySnapshot = {
        items: curr.project.items,
        targetLang: curr.project.targetLang,
        targetLocaleName: curr.project.targetLocaleName,
        translationsByLang: curr.project.translationsByLang,
        selectedId: curr.selectedId,
      };

      return {
        project: {
          ...curr.project,
          items: next.items,
          targetLang: next.targetLang,
          targetLocaleName: next.targetLocaleName ?? curr.project.targetLocaleName,
          translationsByLang: next.translationsByLang,
          lastModified: Date.now(),
        },
        selectedId: next.selectedId,
        past: [...curr.past, currentSnapshot],
        future: nextFuture,
      };
    });
  }, []);

  // Bulk update multiple items in a single undoable snapshot
  // Keep languages translated in bulk so they can be opened later from the language picker
  const handleSaveLanguages = useCallback((byLang: Record<string, ResourceItem[]>) => {
    setEditorState((curr) => saveLanguages(curr, byLang));
  }, []);

  const pendingShowNewRef = useRef(false);

  // Apply a newer source file: keep translations, flag changed strings for review, drop removed ones
  const handleApplySourceUpdate = useCallback(
    (parsed: { items: ResourceItem[]; resourcesAttributes?: string; indentStyle?: string; itemIndentStyle?: string }, rawXml: string) => {
      lastEditRef.current = { itemId: '', timestamp: 0 };
      pendingShowNewRef.current = true;
      setEditorState((curr) => updateSource(curr, parsed, rawXml));
    },
    []
  );

  const handleBulkUpdateTranslations = useCallback((updatedItems: ResourceItem[]) => {
    if (!updatedItems || updatedItems.length === 0) return;
    lastEditRef.current = { itemId: '', timestamp: 0 };
    setEditorState((curr) => bulkUpdate(curr, updatedItems));
  }, []);

  const handleResetItemHistory = useCallback((itemId: string) => {
    if (lastEditRef.current.itemId === itemId) {
      lastEditRef.current = { itemId: '', timestamp: 0 };
    }

    const clearItem = (item: ResourceItem): ResourceItem => {
      if (item.id !== itemId) return item;
      if (item.type === 'string') {
        return {
          ...item,
          target: '',
          status: 'untranslated',
          translationSource: undefined,
        };
      }
      if (item.type === 'plural') {
        return {
          ...item,
          items: item.items.map((pi) => ({ ...pi, target: '' })),
          status: 'untranslated',
          translationSource: undefined,
        };
      }
      if (item.type === 'array') {
        return {
          ...item,
          items: item.items.map((ai) => ({ ...ai, target: '' })),
          status: 'untranslated',
          translationSource: undefined,
        };
      }
      return item;
    };

    setEditorState((curr) => {
      const nextItems = curr.project.items.map(clearItem);
      const nextPast = curr.past.map((snap) => ({
        ...snap,
        items: snap.items.map(clearItem),
      }));
      const nextFuture = curr.future.map((snap) => ({
        ...snap,
        items: snap.items.map(clearItem),
      }));

      return {
        ...curr,
        project: {
          ...curr.project,
          items: nextItems,
          lastModified: Date.now(),
        },
        past: nextPast,
        future: nextFuture,
      };
    });
  }, []);

  const quickFilters = useQuickFilters();
  const quickActive = quickFilters.active;
  const isMdScreen = useMediaQuery('(min-width: 768px)');

  // Everything (editor navigation, table, strings list) follows one order: translated, untranslated, needs review.
  // Each string's group is fixed for the session (re-taken when another file/language opens), so strings don't
  // jump around while they are being translated.
  const orderScope = `${project.id}|${project.targetLang}|${project.items.length}`;
  const [orderGroups, setOrderGroups] = useState(() => ({ scope: orderScope, map: computeGroups(project.items) }));
  let groupMap = orderGroups.map;
  if (orderGroups.scope !== orderScope) {
    groupMap = computeGroups(project.items);
    setOrderGroups({ scope: orderScope, map: groupMap });
  }
  const orderedItems = useMemo(() => orderItems(project.items, groupMap), [project.items, groupMap]);
  // How many strings the active filters leave (shown on the strings-list buttons)
  const visibleCount = useMemo(
    () => (quickFilters.active.length === 0 ? orderedItems.length : applyQuickSnapshot(orderedItems, quickFilters).length),
    [orderedItems, quickFilters]
  );

  // Navigation follows the quick filters: only the strings that pass them are visited.
  // If nothing passes (e.g. a remembered filter that matches nothing in this file) the whole file is used.
  const navItems = useMemo(() => {
    const filtered = applyQuickSnapshot(orderedItems, quickFilters);
    return filtered.length > 0 ? filtered : orderedItems;
  }, [orderedItems, quickFilters]);

  // Take a fresh snapshot of what the filters select whenever another file/language opens (not on every edit).
  const itemsForSnapshotRef = useRef(project.items);
  useEffect(() => {
    itemsForSnapshotRef.current = project.items;
  });
  // After a source update, switch on the "new" filter automatically (once the merged strings are in)
  useEffect(() => {
    if (!pendingShowNewRef.current) return;
    pendingShowNewRef.current = false;
    if (itemsForSnapshotRef.current.some((i) => i.sourceChange)) showOnlyNewStrings(itemsForSnapshotRef.current);
  }, [project.items]);
  const snapshotScope = `${project.id}|${project.targetLang}|${project.items.length}`;
  useEffect(() => {
    resetQuickSnapshot(itemsForSnapshotRef.current);
  }, [snapshotScope]);
  const navIndexOf = useCallback(
    (id: string) => orderedItems.findIndex((i) => i.id === id),
    [orderedItems]
  );
  const orderPos = useMemo(() => orderedItems.findIndex((i) => i.id === selectedId), [orderedItems, selectedId]);

  // Switching filters moves the editor to the first matching string when the current one no longer matches.
  const quickKey = quickActive.join(',');
  const [lastQuickKey, setLastQuickKey] = useState(quickKey);
  if (lastQuickKey !== quickKey) {
    // Adjusted during render (like the selection fix-up above), which avoids an extra effect pass
    setLastQuickKey(quickKey);
    if (!navItems.some((i) => i.id === selectedId)) {
      const firstId = navItems[0].id;
      setEditorState((prev) => ({ ...prev, selectedId: firstId }));
    }
  }

  const navPosition = navItems.findIndex((i) => i.id === selectedId);

  const handleNavigatePrevious = useCallback(() => {
    for (let i = navItems.length - 1; i >= 0; i--) {
      if (navIndexOf(navItems[i].id) < orderPos) {
        setSelectedId(navItems[i].id);
        return;
      }
    }
  }, [navItems, navIndexOf, orderPos, setSelectedId]);

  const handleNavigateNext = useCallback(() => {
    const next = navItems.find((i) => navIndexOf(i.id) > orderPos);
    if (next) {
      setSelectedId(next.id);
      return;
    }
    // At the end of the list: wrap to the first untranslated string, else the first one
    // that needs review, else the first string in the list. The current item is skipped
    // so skipping at the last string never lands back on itself.
    const rest = navItems.filter((i) => i.id !== selectedId);
    const wrap =
      untranslatedForNav(rest)[0] ??
      rest.find((i) => i.status === 'needs_review') ??
      rest[0] ??
      navItems[0];
    if (wrap) setSelectedId(wrap.id);
  }, [navItems, navIndexOf, orderPos, selectedId, setSelectedId]);

  // The next strings that still need a translation, for the Suggest button's prefetch
  const getUpcoming = useCallback(() => upcomingUntranslated(navItems, navPosition), [navItems, navPosition]);

  const handleNavigateNextUntranslated = useCallback(() => {
    const untranslated = untranslatedForNav(navItems);
    if (untranslated.length === 0) return;
    const next = untranslated.find((i) => navIndexOf(i.id) > orderPos) ?? untranslated[0];
    setSelectedId(next.id);
  }, [navItems, navIndexOf, orderPos, setSelectedId]);

  useGlobalShortcuts({
    onUndo: handleUndo,
    onRedo: handleRedo,
    onNext: handleNavigateNext,
    onPrevious: handleNavigatePrevious,
    onNextUntranslated: handleNavigateNextUntranslated,
    onShowHelp: openShortcuts,
  });

  // Handle Load Sample Project
  const handleLoadSample = useCallback(() => {
    const sample = createDefaultProject();
    lastEditRef.current = { itemId: '', timestamp: 0 };
    originalFileStateRef.current = {
      fileId: sample.id,
      rawXml: sample.rawSourceXml,
      items: structuredClone(sample.items),
    };
    setActiveFileId(sample.id);
    setEditorState({
      project: sample,
      selectedId: startingId(sample.items),
      past: [],
      future: [],
    });
    setFilterStatus('all');
    setSourceFilter('all');
    setSearchQuery('');
  }, [setFilterStatus, setSourceFilter]);

  // File management actions: Switch, Rename, Reset, Delete
  const handleSelectFile = useCallback((fileId: string) => {
    const targetFile = storedFiles.find((f) => f.id === fileId);
    if (!targetFile || !targetFile.project) return; // an unreadable body cannot be opened

    lastEditRef.current = { itemId: '', timestamp: 0 };
    originalFileStateRef.current = {
      fileId: targetFile.id,
      rawXml: targetFile.originalRawXml,
      items: structuredClone(targetFile.originalItems),
    };
    setActiveFileId(targetFile.id);

    setEditorState({
      project: targetFile.project,
      selectedId: getLastSelectedId(targetFile.project.id, targetFile.project.items) ?? (targetFile.project.items[0]?.id || ''),
      past: [],
      future: [],
    });
    setFilterStatus('all');
    setSourceFilter('all');
    setSearchQuery('');
  }, [storedFiles, setFilterStatus, setSourceFilter]);

  const handleRenameFile = useCallback((fileId: string, newName: string) => {
    const updated = renameStoredFile(fileId, newName);
    setStoredFiles(updated);
    if (project.id === fileId) {
      setEditorState((prev) => ({
        ...prev,
        project: {
          ...prev.project,
          name: newName,
          sourceFileName: newName,
        },
      }));
    }
  }, [project.id]);

  const handleResetFile = useCallback((fileId: string) => {
    const { files: updated, resetFile } = resetStoredFileToOriginal(fileId);
    setStoredFiles(updated);
    if (resetFile && project.id === fileId) {
      originalFileStateRef.current = {
        fileId: resetFile.id,
        rawXml: resetFile.originalRawXml,
        items: structuredClone(resetFile.originalItems),
      };
      setEditorState({
        project: resetFile.project,
        selectedId: resetFile.project.items[0]?.id || '',
        past: [],
        future: [],
      });
    }
  }, [project.id]);

  const handleDeleteFile = useCallback((fileId: string) => {
    const updated = deleteStoredFile(fileId);
    setStoredFiles(updated);
    if (project.id === fileId) {
      // Only a file whose body was read can be opened; with none left, the default project takes over.
      const next = firstReadableFile(updated);
      if (next) {
        handleSelectFile(next.id);
      } else {
        const defaultProj = createDefaultProject();
        originalFileStateRef.current = {
          fileId: defaultProj.id,
          rawXml: defaultProj.rawSourceXml,
          items: structuredClone(defaultProj.items),
        };
        setActiveFileId(defaultProj.id);
        setEditorState({
          project: defaultProj,
          selectedId: defaultProj.items[0]?.id || '',
          past: [],
          future: [],
        });
      }
    }
  }, [project.id, handleSelectFile]);

  // Handle Locale Change with translations caching per language so nothing is lost!
  // Picking a source language by hand replaces the detected one.
  const handleSourceLangChange = useCallback((code: string) => {
    setEditorState((curr) => ({
      ...curr,
      project: { ...curr.project, sourceLang: code, lastModified: Date.now() },
    }));
  }, []);

  // The translator reads the open project's source language from here.
  useEffect(() => {
    setActiveSourceLang(project.sourceLang);
  }, [project.sourceLang]);

  const handleLanguageChange = useCallback((newLocale: string) => {
    lastEditRef.current = { itemId: '', timestamp: 0 };
    setEditorState((curr) => changeLanguage(curr, newLocale));
  }, []);

  const canUndo = past.length > 0;
  const canRedo = future.length > 0;

  // A dialog mounts the first time it opens and stays mounted after that: its chunk is then not part of the
  // startup bundle, and its state and closing animation behave exactly as they did when it mounted with the app.
  const showExportModal = useEverOpened(isExportOpen);
  const showImportModal = useEverOpened(isImportOpen);
  const showFilesModal = useEverOpened(isFilesModalOpen);
  const showMultiLangModal = useEverOpened(isMultiLangOpen);
  const showUpdateSourceModal = useEverOpened(isUpdateSourceOpen);
  const showShortcutsModal = useEverOpened(isShortcutsOpen);
  const showLanguageModal = useEverOpened(isLanguageModalOpen);

  // Stable callbacks: child components can skip re-rendering when unrelated state changes
  const openImport = useCallback(() => setIsImportOpen(true), []);
  const openExport = useCallback(() => setIsExportOpen(true), []);
  const openLanguageModal = useCallback(() => setIsLanguageModalOpen(true), []);
  const openFilesModal = useCallback(() => setIsFilesModalOpen(true), []);
  const openMobileDrawer = useCallback(() => setMobileDrawerOpen(true), []);
  const closeMobileDrawer = useCallback(() => setMobileDrawerOpen(false), []);
  const selectItem = useCallback((id: string) => setSelectedId(id), [setSelectedId]);
  const selectItemInEditor = useCallback(
    (id: string) => {
      setSelectedId(id);
      setActiveView('editor');
    },
    [setSelectedId]
  );

  const splitActive = landscape && activeView === 'editor';
  // portrait: the top area slides away while typing if the keyboard leaves too little room for the text
  const kbCollapsed = useKeyboardCollapse(!splitActive && activeView === 'editor');
  useSourceWindow(!splitActive && activeView === 'editor', kbCollapsed);
  const slideAway = (node: React.ReactNode) => (
    <div
      className="grid"
      style={{
        gridTemplateRows: kbCollapsed ? '0fr' : '1fr',
        // grid 0fr alone only clips the box: the children keep their boxes and stay visible to
        // assistive tech and element queries. Hide for real, but only after the slide finishes.
        transition: kbCollapsed
          ? 'grid-template-rows 0.2s ease-out, visibility 0s linear 0.2s'
          : 'grid-template-rows 0.2s ease-out',
        visibility: kbCollapsed ? 'hidden' : undefined,
      }}
      inert={kbCollapsed}
    >
      <div className={`min-h-0 ${kbCollapsed ? 'overflow-hidden' : ''}`}>{node}</div>
    </div>
  );
  const renderHeader = (part: 'all' | 'bar' | 'stats' | 'legend' | 'track' | 'dock' | 'barTrack' | 'tableLegend') => (
      <Header
        part={part}
        onOpenStringsList={openMobileDrawer}
        stringsCount={visibleCount}
        project={project}
        activeView={activeView}
        onViewChange={setActiveView}
        onOpenImport={openImport}
        onOpenExport={openExport}
        onLoadSample={handleLoadSample}
        onLanguageChange={handleLanguageChange}
        onOpenLanguageModal={openLanguageModal}
        appLang={appLang}
        onAppLangChange={setAppLang}
        uiLang={uiLang}
        appTheme={appTheme}
        onAppThemeChange={setAppTheme}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        undoCount={past.length}
        redoCount={future.length}
        autoTranslate={autoTranslate}
        onToggleAutoTranslate={handleToggleAutoTranslate}
        predictiveWords={predictiveWords}
        onTogglePredictiveWords={handleTogglePredictiveWords}
        autoCorrect={autoCorrect}
        onToggleAutoCorrect={handleToggleAutoCorrect}
        onResetItemHistory={handleResetItemHistory}
        onSelectString={selectItemInEditor}
        onOpenFilesModal={openFilesModal}
        onOpenShortcuts={openShortcuts}
        onOpenUpdateSource={openUpdateSource}
        onOpenMultiLang={openMultiLang}
        savedFilesCount={storedFiles.length}
        currentFileName={project.sourceFileName || project.name}
      />
  );
  const stringsDrawerNode = (
    <StringsListDrawer
      always
      isOpen={mobileDrawerOpen}
      onClose={closeMobileDrawer}
      items={orderedItems}
      count={visibleCount}
      selectedId={selectedId}
      onSelect={selectItemInEditor}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      filterStatus={filterStatus}
      onFilterChange={setFilterStatus}
      sourceFilter={sourceFilter}
      onSourceFilterChange={setSourceFilter}
      targetLang={project.targetLang}
      targetLocaleName={project.targetLocaleName}
      appLang={appLang}
      onBulkUpdateTranslations={handleBulkUpdateTranslations}
      onResetItemHistory={handleResetItemHistory}
    />
  );
  // In the table view the counts line moves into the table's collapsing top block
  const headerNode = renderHeader(activeView === 'editor' ? 'all' : 'barTrack');
  const quickBarNode = (
              <div className={`${splitActive ? '' : 'md:hidden'} flex flex-col gap-2 px-4 pt-0.5 pb-2 bg-[var(--app-bg)] text-xs`}>
                <div className="flex items-center gap-2 flex-wrap">
                <button
                  id="mobile-drawer-btn"
                  onClick={openMobileDrawer}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-transparent shadow-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer m3-state-layer"
                >
                  <Menu className="w-4 h-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span data-i18n>
                    {t('strings_list', visibleCount)}
                  </span>
                </button>
                <QuickFilterButton appLang={appLang} />
                </div>
                <QuickFilterBar appLang={appLang} items={project.items} />
              </div>
  );
  const editorNode = (
    <Deferred>
      {currentItem ? (
        <TranslationEditor
          item={currentItem}
          currentIndex={Math.max(0, navPosition)}
          totalCount={navItems.length}
          targetLang={project.targetLang}
          targetLocaleName={project.targetLocaleName}
          appLang={appLang}
          onUpdateTranslation={handleUpdateTranslation}
          onNavigatePrevious={handleNavigatePrevious}
          onNavigateNext={handleNavigateNext}
          onNavigateNextUntranslated={handleNavigateNextUntranslated}
          onLanguageChange={handleLanguageChange}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          undoCount={past.length}
          redoCount={future.length}
          autoTranslate={autoTranslate}
          predictiveWords={predictiveWords}
          autoCorrect={autoCorrect}
          bottomPortal={splitActive ? bottomEl : null}
          onResetItemHistory={handleResetItemHistory}
          sourceLang={project.sourceLang}
          onSourceLangChange={handleSourceLangChange}
          getUpcoming={getUpcoming}
        />
      ) : (
        <div className="flex flex-col items-center justify-center h-full p-8 text-center text-slate-400">
          <p data-i18n className="text-base font-semibold text-slate-600 dark:text-slate-300">
            {t('no_strings_found')}
          </p>
          <p data-i18n className="text-xs mt-1">
            {t('import_a_strings_xml_file')}
          </p>
        </div>
      )}
    </Deferred>
  );
  // physical side of the info half: logical start (right in RTL, left in LTR) unless swapped
  const isRtlUi = appLang === 'ar';
  const infoOnLeft = isRtlUi ? split.swapped : !split.swapped;

  // The banner's own save: the same generator and the same file save the export path uses, without its dialog,
  // so a copy can leave the app while saving is broken.
  const handleSaveCopy = () => {
    const xml = backupXml(project);
    // The same save the Files export uses: Documents on Android, a download in the browser.
    return saveToDevice(new Blob([xml], { type: 'application/xml;charset=utf-8;' }), exportXmlName(project)).then(() => undefined);
  };

  return (
    <div
      className={`${landscape && typing ? 'kb-open ' : ''}flex flex-col h-screen w-screen overflow-hidden bg-app text-app font-sans antialiased`}
      style={{
        // keep clear of the Android status / navigation bars (inset vars come from Capacitor, env() from browsers)
        paddingTop: 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))',
        paddingBottom: 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'var(--safe-area-inset-left, env(safe-area-inset-left, 0px))',
        paddingRight: 'var(--safe-area-inset-right, env(safe-area-inset-right, 0px))',
      }}
    >
      {/* One sheet handle for whichever dialog is open; it portals itself into the top-most dialog */}
      <DialogSheetHandles />

      <StorageWarning onSaveCopy={handleSaveCopy} />
      <EngineLoadWarning />

      {!splitActive && (activeView === 'editor' ? slideAway(headerNode) : headerNode)}

      {splitActive && (
        <div className="flex-1 flex flex-col min-h-0">
          <div ref={splitRef} className="flex-1 flex min-h-0 relative">
            {/* Info half: progress, list/filter buttons, source text and shortcut bars */}
            <div
              style={{ flex: `${split.ratio} 1 0%`, order: split.swapped ? 3 : 1 }}
              className="min-w-0 h-full overflow-y-auto no-scrollbar overscroll-contain flex flex-col bg-app"
            >
              <main className="flex-1 min-h-0">{editorNode}</main>
              <div className="kb-hide">
              {quickFilters.open ? (
                <div className="px-3 py-2 flex justify-end">
                  <QuickFilterBar appLang={appLang} items={project.items} />
                </div>
              ) : (
                renderHeader('legend')
              )}
              </div>
            </div>

            <div style={{ order: 2 }} className="flex">
              <SplitDivider
                containerRef={splitRef}
                infoOnLeft={infoOnLeft}
                onRatioChange={split.setRatio}
                onSwap={split.toggleSwapped}
                isAr={isRtlUi}
              />
            </div>

            {/* Writing half: the textarea and its buttons are rendered here by the editor */}
            <div
              ref={setBottomEl}
              style={{ flex: `${1 - split.ratio} 1 0%`, order: split.swapped ? 1 : 3 }}
              className="min-w-0 h-full overflow-y-auto no-scrollbar overscroll-contain flex flex-col gap-2 p-2 bg-[#F8F9FA] dark:bg-[#0E1015]"
            />
          </div>
          {/* Shared dock and progress line, at the bottom */}
          {stringsDrawerNode}
          <div className="kb-hide">{renderHeader('dock')}{renderHeader('track')}</div>
        </div>
      )}

      {/* Main Workspace Area */}
      {!splitActive && (
      <div className="flex-1 flex min-h-0 relative">
        {activeView === 'editor' ? (
          <>
            {/* Left Sidebar (Desktop / Tablet): Strings List */}
            {isMdScreen && (
            <div className="hidden md:block w-76 lg:w-84 xl:w-92 shrink-0 h-full">
              <StringList
                panelSurface
                items={orderedItems}
                selectedId={selectedId}
                onSelect={selectItem}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                filterStatus={filterStatus}
                onFilterChange={setFilterStatus}
                sourceFilter={sourceFilter}
                onSourceFilterChange={setSourceFilter}
                targetLang={project.targetLang}
                targetLocaleName={project.targetLocaleName}
                appLang={appLang}
                onBulkUpdateTranslations={handleBulkUpdateTranslations}
                onResetItemHistory={handleResetItemHistory}
              />
            </div>
            )}

            {/* Center: Translation Editor */}
            <main className="flex-1 h-full min-w-0 flex flex-col overflow-hidden relative">
              {slideAway(quickBarNode)}

              {editorNode}
            </main>

            {/* Mobile Strings List Drawer - identical snappy 200ms motion & feel matching the side drawer */}
            <StringsListDrawer
              isOpen={mobileDrawerOpen}
              onClose={closeMobileDrawer}
              items={orderedItems}
              count={visibleCount}
              selectedId={selectedId}
              onSelect={selectItemInEditor}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              filterStatus={filterStatus}
              onFilterChange={setFilterStatus}
              sourceFilter={sourceFilter}
              onSourceFilterChange={setSourceFilter}
              targetLang={project.targetLang}
              targetLocaleName={project.targetLocaleName}
              appLang={appLang}
              onBulkUpdateTranslations={handleBulkUpdateTranslations}
              onResetItemHistory={handleResetItemHistory}
            />
          </>
        ) : (
          /* Table View */
          <main className="flex-1 h-full overflow-hidden">
            <Deferred>
              <TableView
                sourceLang={project.sourceLang}
                statsNode={renderHeader('tableLegend')}
                items={orderedItems}
                selectedId={selectedId}
                onSelectString={selectItemInEditor}
                onUpdateTranslation={handleUpdateTranslation}
                targetLang={project.targetLang}
                targetLocaleName={project.targetLocaleName}
                appLang={appLang}
                onBulkUpdateTranslations={handleBulkUpdateTranslations}
                onResetItemHistory={handleResetItemHistory}
                filterStatus={filterStatus}
                onFilterChange={setFilterStatus}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                sourceFilter={sourceFilter}
              />
            </Deferred>
          </main>
        )}
      </div>
      )}

      {/* Import Modal */}
      {showMultiLangModal && (
        <Deferred>
          <MultiLanguageModal
            isOpen={isMultiLangOpen}
            onClose={closeMultiLang}
            project={project}
            onSaveLanguages={handleSaveLanguages}
            appLang={appLang}
          />
        </Deferred>
      )}
      {showUpdateSourceModal && (
        <Deferred>
          <UpdateSourceModal
            isOpen={isUpdateSourceOpen}
            onClose={closeUpdateSource}
            project={project}
            onApply={handleApplySourceUpdate}
            appLang={appLang}
          />
        </Deferred>
      )}
      <UsagePanel />
      {showShortcutsModal && (
        <Deferred>
          <ShortcutsModal isOpen={isShortcutsOpen} onClose={closeShortcuts} appLang={appLang} />
        </Deferred>
      )}
      {showImportModal && (
        <Deferred>
          <ImportModal
            isOpen={isImportOpen}
            onClose={() => setIsImportOpen(false)}
            onImportComplete={(newProject) => {
              lastEditRef.current = { itemId: '', timestamp: 0 };
              originalFileStateRef.current = {
                fileId: newProject.id,
                rawXml: newProject.rawSourceXml,
                items: structuredClone(newProject.items),
              };
              setActiveFileId(newProject.id);
              setEditorState({
                project: newProject,
                selectedId: newProject.items[0]?.id || '',
                past: [],
                future: [],
              });
              setFilterStatus('all');
              setSourceFilter('all');
              setSearchQuery('');
            }}
            onLoadSample={handleLoadSample}
            appLang={appLang}
          />
        </Deferred>
      )}

      {/* Stored XML Files Modal */}
      {showFilesModal && (
        <Deferred>
          <FilesModal
            isOpen={isFilesModalOpen}
            onClose={() => setIsFilesModalOpen(false)}
            storedFiles={storedFiles}
            activeFileId={project.id}
            currentProject={project}
            onSelectFile={handleSelectFile}
            onRenameFile={handleRenameFile}
            onDeleteFile={handleDeleteFile}
            onResetFile={handleResetFile}
            onOpenImport={openImport}
            appLang={appLang}
          />
        </Deferred>
      )}

      {/* Export Modal */}
      {/* filterStatus/sourceFilter are intentionally not passed here: they are dead placeholders in this file
          (real filtering lives in the quickFilters store used by TableView), so passing them would make the
          modal's own filter pills a no-op. Leaving them out lets ExportModal manage its filter pills itself. */}
      {showExportModal && (
        <Deferred>
          <ExportModal
            isOpen={isExportOpen}
            onClose={() => setIsExportOpen(false)}
            project={project}
            searchQuery={searchQuery}
            appLang={appLang}
          />
        </Deferred>
      )}

      {/* Global Target Language Switcher Dialog */}
      {showLanguageModal && (
        <Deferred>
          <LanguageSelectorModal
            isOpen={isLanguageModalOpen}
            onClose={() => setIsLanguageModalOpen(false)}
            currentLang={project.targetLang}
            onSelectLanguage={(lang) => handleLanguageChange(lang.code)}
            appLang={appLang}
          />
        </Deferred>
      )}
    </div>
  );
}
