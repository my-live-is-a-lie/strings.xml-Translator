import React, { useRef, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { ResourceItem, TranslationProject } from '../types';
import { SUPPORTED_LANGUAGES, getArabicLanguageName } from '../utils/language/languages';
import { bulkTranslateItems, getActiveProviderId, getAllTranslationProviders, withTranslationProvider } from '../utils/translation/translator';
import { getProviderDisplayName } from './providers/providerDisplayName';
import { blankItems, downloadZip, itemsForLanguage, needsTranslation, safeFileBase, valuesDirFor, xmlForLanguage } from '../utils/language/multiLang';
import { useDialog } from '../utils/editor/useDialog';
import { useT } from '../i18n/i18n';

type LangStatus = { state: 'pending' | 'running' | 'done' | 'error'; done: number; total: number; message?: string };

interface MultiLanguageModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: TranslationProject;
  /** Stores the translated languages in the project so they can be opened later from the language picker */
  onSaveLanguages: (byLang: Record<string, ResourceItem[]>) => void;
  appLang?: 'ar' | 'en';
}

export const MultiLanguageModal: React.FC<MultiLanguageModalProps> = ({
  isOpen,
  onClose,
  project,
  onSaveLanguages,
  appLang = 'ar',
}) => {
  const { t, tb } = useT();
  const isAr = appLang === 'ar';
  const dialogRef = useDialog(isOpen, onClose);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statuses, setStatuses] = useState<Record<string, LangStatus>>({});
  const [results, setResults] = useState<Record<string, ResourceItem[]>>({});
  // Which provider translated each language, so it can be shown under the language row
  const [usedProviders, setUsedProviders] = useState<Record<string, string>>({});
  // Providers that need a key are only offered once a key has been saved; the choice applies to this run only
  const [providers] = useState(() => getAllTranslationProviders().filter((p) => p.isBuiltIn || p.apiKey));
  const [providerId, setProviderId] = useState(() => {
    const active = getActiveProviderId();
    return providers.some((p) => p.id === active) ? active : providers[0]?.id ?? '';
  });
  const [running, setRunning] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [saved, setSaved] = useState(false);
  const cancelRef = useRef(false);

  if (!isOpen) return null;

  const langName = (code: string, name: string, native: string) => (isAr ? getArabicLanguageName(code, name) : `${name} (${native})`);
  const visible = SUPPORTED_LANGUAGES.filter((l) => {
    const q = query.trim().toLowerCase();
    return !q || l.code.toLowerCase().includes(q) || l.name.toLowerCase().includes(q) || l.nativeName.toLowerCase().includes(q) || getArabicLanguageName(l.code, l.name).includes(q);
  });
  const doneCount = Object.entries(statuses).filter(([code, s]) => s.state === 'done' && selected.has(code)).length;

  const toggle = (code: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  const start = async () => {
    cancelRef.current = false;
    setRunning(true);
    setSaved(false);
    // Skip languages already translated with the currently selected provider; re-translate the rest
    // (including ones done with a different provider, which forces a full redo with the new one)
    const codes = SUPPORTED_LANGUAGES.map((l) => l.code).filter(
      (c) => selected.has(c) && (statuses[c]?.state !== 'done' || usedProviders[c] !== providerId)
    );
    setStatuses((s) => ({ ...s, ...Object.fromEntries(codes.map((c) => [c, { state: 'pending', done: 0, total: 0 } as LangStatus])) }));
    const out: Record<string, ResourceItem[]> = {};

    for (const code of codes) {
      if (cancelRef.current) break;
      const isRetranslation = statuses[code]?.state === 'done';
      const base = isRetranslation ? blankItems(itemsForLanguage(project, code)) : itemsForLanguage(project, code);
      const todo = base.filter(needsTranslation);
      setStatuses((s) => ({ ...s, [code]: { state: 'running', done: 0, total: todo.length } }));
      try {
        const translated = await withTranslationProvider(providerId, () =>
          bulkTranslateItems(todo, code, getArabicLanguageName(code), (done, total) =>
            setStatuses((s) => ({ ...s, [code]: { state: 'running', done, total } }))
          )
        );
        const byId = new Map(translated.map((t) => [t.id, t]));
        out[code] = base.map((item) => byId.get(item.id) ?? item);
        setStatuses((s) => ({ ...s, [code]: { state: 'done', done: todo.length, total: todo.length } }));
        setUsedProviders((s) => ({ ...s, [code]: providerId }));
      } catch (err) {
        setStatuses((s) => ({
          ...s,
          [code]: { state: 'error', done: 0, total: todo.length, message: err instanceof Error ? err.message : String(err) },
        }));
      }
    }
    setResults((prev) => ({ ...prev, ...out }));
    setRunning(false);
  };

  // Only languages that were both translated (present in results) AND are still checked are included
  const downloadableCodes = Object.keys(results).filter((code) => selected.has(code));

  const download = async () => {
    setZipping(true);
    try {
      const files = downloadableCodes.map((code) => ({
        path: `${valuesDirFor(code)}/strings.xml`,
        content: xmlForLanguage(project, results[code], code),
      }));
      await downloadZip(files, `${safeFileBase(project.name || 'strings')}-translations.zip`);
    } finally {
      setZipping(false);
    }
  };

  const clearSelection = () => setSelected(new Set());

  // "Start translating" is only actionable when at least one checked language still needs translating,
  // or was translated with a different provider than the one currently selected (allows re-translating it)
  const canStart = Array.from(selected).some(
    (code) => statuses[code]?.state !== 'done' || usedProviders[code] !== providerId
  );
  // The ZIP download (and its Clear button) only appear once a translation run has finished with results
  const showDownload = !running && Object.keys(results).length > 0;

  const close = () => {
    if (running) cancelRef.current = true;
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 overflow-hidden" onClick={close}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="multilang-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white dark:bg-[#1E1F20] rounded-3xl m3-elevation-3 border border-slate-200/80 dark:border-slate-800/80 p-6 flex flex-col gap-4 max-h-[90vh] outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div>
              <h2 data-i18n id="multilang-title" className="text-lg font-semibold text-slate-900 dark:text-white">
                {t('translate_several_languages_zip')}
              </h2>
              <p data-i18n className="text-xs text-slate-600 dark:text-slate-400">
                {t('only_untranslated_strings_are_translat')}
              </p>
            </div>
          </div>
          <button type="button" onClick={close} aria-label={t('close')} className="p-2 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <input
          id="multilang-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          disabled={running}
          placeholder={t('search_languages')}
          aria-label={t('search_languages_2')}
          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#131720] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1EB996]/40"
        />

        <ul className="overflow-y-auto min-h-0 max-h-72 grid grid-cols-1 sm:grid-cols-2 gap-1.5 pe-1" aria-label={t('languages')}>
          {visible.map((l) => {
            const st = statuses[l.code];
            const isCurrent = l.code.toLowerCase() === project.targetLang.toLowerCase();
            const usedProvider = st?.state === 'done' ? providers.find((p) => p.id === usedProviders[l.code]) : undefined;
            return (
              <li key={l.code}>
                <label className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60">
                  <input
                    type="checkbox"
                    checked={selected.has(l.code)}
                    onChange={() => toggle(l.code)}
                    disabled={running}
                    className="w-4 h-4 accent-[#1EB996]"
                    data-lang={l.code}
                  />
                  <span className="flex-1 min-w-0 truncate text-slate-800 dark:text-slate-100">
                    {langName(l.code, l.name, l.nativeName)}
                    <span className="ms-1 font-mono text-[10px] text-slate-500 dark:text-slate-400" dir="ltr">{l.androidDir}</span>
                    {isCurrent && <span data-i18n className="ms-1 text-[10px] text-[#1EB996]">{t('current')}</span>}
                  </span>
                  {st?.state === 'running' && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-slate-500" aria-live="polite">
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      {st.done}/{st.total}
                    </span>
                  )}
                  {st?.state === 'done' && <Check className="w-4 h-4 text-emerald-500" aria-label={t('done')} />}
                  {st?.state === 'error' && (
                    <span data-i18n className="text-[10px] text-rose-500" title={st.message}>
                      {t('failed')}
                    </span>
                  )}
                </label>
                {usedProvider && (
                  <div className="px-3 pt-0.5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {getProviderDisplayName(usedProvider, isAr)}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
          <span data-i18n className="shrink-0">{t('translation_provider')}</span>
          <select
            id="multilang-provider"
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            disabled={running}
            className="flex-1 min-w-0 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#1E1F20] text-slate-800 dark:text-slate-100"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {getProviderDisplayName(p, isAr)}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-xs text-slate-600 dark:text-slate-400" aria-live="polite">
            {t('selected', selected.size)}
            {doneCount > 0 && (t('ready', doneCount))}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {running ? (
              <button type="button" onClick={() => (cancelRef.current = true)} className="px-4 py-2 rounded-full border border-slate-300 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                {tb('stop_after_current_language')}
              </button>
            ) : (
              <button
                id="multilang-start"
                type="button"
                onClick={start}
                disabled={!canStart}
                className="px-4 py-2 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] dark:bg-[#1EB996] dark:hover:bg-[#19A585] text-white text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                {tb('start_translating_2')}
              </button>
            )}
            <button
              id="multilang-save"
              type="button"
              onClick={() => {
                onSaveLanguages(results);
                setSaved(true);
              }}
              disabled={Object.keys(results).length === 0 || running}
              className="px-4 py-2 rounded-full border border-slate-300 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
            >
              {saved ? (t('saved_to_project')) : t('save_to_project')}
            </button>
            {showDownload && (
              <>
                <button
                  id="multilang-download"
                  type="button"
                  onClick={download}
                  disabled={downloadableCodes.length === 0 || zipping}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1EB996] hover:bg-[#19A585] text-white text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                >
                  {zipping && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                  {t('download_zip')}
                </button>
                <button
                  id="multilang-clear"
                  type="button"
                  onClick={clearSelection}
                  className="px-4 py-2 rounded-full border border-slate-300 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {t('clear')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
