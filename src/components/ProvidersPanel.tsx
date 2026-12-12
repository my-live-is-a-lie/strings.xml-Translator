import React, {
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  KeyRound,
  Plus,
} from 'lucide-react';
import {
  TranslationProviderConfig,
  getAllTranslationProviders,
  GTX_STATUS_EVENT,
  gtxLooksUnavailable,
  getActiveProviderId,
  setActiveProviderId,
  removeCustomProvider,
} from '../utils/translation/translator';
import { AddProviderForm } from './providers/AddProviderForm';
import { ActiveProviderControls } from './providers/ActiveProviderControls';
import { ProviderListItem } from './providers/ProviderListItem';
import { DeleteProviderDialog } from './providers/DeleteProviderDialog';
import { useT, tg } from '../i18n/i18n';
import { PREFETCH_HINT_MS, PREFETCH_MAX, PREFETCH_MIN, setPrefetchCount, setPrefetchEnabled, usePrefetchCount, usePrefetchEnabled } from '../utils/translation/prefetchSettings';
import { STRING_KEY_HINT_MS, providerAcceptsStringKey, setStringKeyEnabled, useStringKeyEnabled } from '../utils/translation/stringKeySettings';
import { getActiveProvider } from '../utils/translation/translatorCore';
import { openUsagePanel, setShowUsageLine, useShowUsageLine } from '../utils/translation/usageMeter';
import { getProviderRuntimeErrorsSnapshot, subscribeModelLists } from '../utils/translation/providerModels';

export function getProviderDisplayName(prov: TranslationProviderConfig | undefined, isAr: boolean): string {
  if (!prov) return tg('google_translate');
  if (!isAr || !prov.isBuiltIn) return prov.name;
  if (prov.id === 'google') return 'ترجمة جوجل';
  if (prov.id === 'mymemory') return 'ذاكرة الترجمة (MyMemory)';
  return prov.name;
}

interface ProvidersPanelProps {
  isAr: boolean;
  /** Called after providers are added, edited, removed or the active one changes */
  onChanged: () => void;
  /** The project's target language code */
  targetLang: string;
}

export const ProvidersPanel: React.FC<ProvidersPanelProps> = ({ isAr, onChanged, targetLang }) => {
  const { t } = useT();
  // Translation Providers state inside the sidebar
  const [providersPanelOpen, setProvidersPanelOpen] = useState(false);
  // The icon opens the usage settings; only one of the two panels is open at a time
  const [usagePanelOpen, setUsagePanelOpen] = useState(false);
  const showUsageLine = useShowUsageLine();
  const prefetchEnabled = usePrefetchEnabled();
  // The short explanation under the batch switch: shown when it is turned on, gone after 15 seconds
  const [prefetchHintOn, setPrefetchHintOn] = useState(false);
  useEffect(() => {
    if (!prefetchHintOn) return;
    const timer = setTimeout(() => setPrefetchHintOn(false), PREFETCH_HINT_MS);
    return () => clearTimeout(timer);
  }, [prefetchHintOn]);
  const prefetchCount = usePrefetchCount();
  // The "send the string key" switch: same short explanation, same 15 seconds, only when it is turned on
  const stringKeyEnabled = useStringKeyEnabled();
  const [stringKeyHintOn, setStringKeyHintOn] = useState(false);
  useEffect(() => {
    if (!stringKeyHintOn) return;
    const timer = setTimeout(() => setStringKeyHintOn(false), STRING_KEY_HINT_MS);
    return () => clearTimeout(timer);
  }, [stringKeyHintOn]);
  const [providersList, setProvidersList] = useState<TranslationProviderConfig[]>(() =>
    getAllTranslationProviders()
  );
  const [selectedProviderId, setSelectedProviderId] = useState<string>(() => getActiveProviderId());

  // Add new API key form state
  const [showAddKeyForm, setShowAddKeyForm] = useState(false);

  // Confirm delete dialog state
  const [providerToDelete, setProviderToDelete] = useState<TranslationProviderConfig | null>(null);

  // The provider whose inline edit form is open
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);

  // Warn when the free Google engine keeps failing, since it relies on an unofficial endpoint.
  // The status is read on every render: it expires with time (no event fires for that), and the
  // panel re-renders when it opens, so the warning is current whenever it is visible.
  const [, setGtxStatusTick] = useState(0);
  useEffect(() => {
    const onChange = () => setGtxStatusTick((n) => n + 1);
    window.addEventListener(GTX_STATUS_EVENT, onChange);
    return () => window.removeEventListener(GTX_STATUS_EVENT, onChange);
  }, []);
  const gtxDown = gtxLooksUnavailable();

  const refresh = () => {
    setProvidersList(getAllTranslationProviders());
    onChanged();
  };

  const handleSelectProvider = (id: string) => {
    setActiveProviderId(id);
    setSelectedProviderId(id);
    onChanged();
  };


  const handleConfirmDeleteProvider = () => {
    if (!providerToDelete) return;
    if (editingProviderId === providerToDelete.id) {
      setEditingProviderId(null);
    }
    removeCustomProvider(providerToDelete.id);
    refresh();
    setSelectedProviderId(getActiveProviderId());
    setProviderToDelete(null);
  };


  const activeProviderObj =
    providersList.find((p) => p.id === selectedProviderId) || providersList[0];
  const providerLabel = (prov?: TranslationProviderConfig) => getProviderDisplayName(prov, isAr);
  // Definite key/account problems (invalid key, exhausted quota) stick on the provider card.
  const providerRuntimeErrors = useSyncExternalStore(subscribeModelLists, getProviderRuntimeErrorsSnapshot);

  return (
    <>
        <div className="flex flex-col shrink-0 rounded-2xl border border-slate-200/90 dark:border-[#2F384B] bg-slate-50/70 dark:bg-[#1B212E] transition-all">
          <div
            className={`w-full flex items-center gap-1 pe-4 ps-2 ${
              providersPanelOpen || usagePanelOpen ? 'rounded-t-2xl' : 'rounded-2xl'
            } bg-slate-100/90 hover:bg-slate-200/70 dark:bg-[#202634] dark:hover:bg-[#2A3244] transition text-slate-800 dark:text-slate-100`}
          >
            <button
              id="drawer-usage-icon-btn"
              type="button"
              aria-expanded={usagePanelOpen}
              aria-label={t('usage_icon_title')}
              title={t('usage_icon_title')}
              onClick={() => {
                setUsagePanelOpen((prev) => !prev);
                setPrefetchHintOn(false);
                setStringKeyHintOn(false);
                setProvidersPanelOpen(false);
              }}
              className={`w-11 h-11 shrink-0 flex items-center justify-center rounded-xl border transition cursor-pointer ${
                usagePanelOpen
                  ? 'border-[#1EB996]/60 bg-[#1EB996]/10'
                  : 'border-transparent hover:border-slate-300 dark:hover:border-[#3A455A] hover:bg-slate-200/70 dark:hover:bg-[#2A3244]'
              }`}
            >
              <Cpu className="w-4 h-4 text-[#1EB996]" />
            </button>
            <button
              id="drawer-translate-providers-btn"
              type="button"
              aria-expanded={providersPanelOpen}
              onClick={() => {
                setProvidersPanelOpen((prev) => !prev);
                setUsagePanelOpen(false);
                setPrefetchHintOn(false);
                setStringKeyHintOn(false);
              }}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 py-3 text-sm font-medium transition cursor-pointer text-start"
            >
              <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
                <span data-i18n className="w-full text-xs sm:text-sm font-semibold truncate">
                  {t('translate_providers')}
                </span>
                <span className="w-full text-[11px] text-[#1EB996] font-medium truncate">
                  {providerLabel(activeProviderObj)}
                </span>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform duration-200 shrink-0 ${
                  providersPanelOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          {usagePanelOpen && (
            <div className="p-3 flex flex-col gap-2 border-t border-slate-200/80 dark:border-[#2A3244]">
              <button
                id="usage-show-line-toggle"
                type="button"
                role="switch"
                aria-checked={showUsageLine}
                onClick={() => setShowUsageLine(!showUsageLine)}
                className="flex items-center justify-between gap-3 cursor-pointer select-none text-start"
              >
                <span className="flex flex-col min-w-0">
                  <span data-i18n className="text-sm leading-5 text-slate-800 dark:text-slate-100">{t('usage_show_line')}</span>
                  <span data-i18n className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">{t('usage_show_line_hint')}</span>
                </span>
                <span
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                    showUsageLine ? 'bg-[#1EB996]' : 'bg-slate-300 dark:bg-[#343E52]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                      showUsageLine ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
              <button
                id="prefetch-toggle"
                type="button"
                role="switch"
                aria-checked={prefetchEnabled}
                onClick={() => {
                  setPrefetchEnabled(!prefetchEnabled);
                  setPrefetchHintOn(!prefetchEnabled);
                }}
                className="flex items-center justify-between gap-3 cursor-pointer select-none text-start"
              >
                <span data-i18n className="text-sm leading-5 text-slate-800 dark:text-slate-100">{t('prefetch_toggle')}</span>
                <span
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                    prefetchEnabled ? 'bg-[#1EB996]' : 'bg-slate-300 dark:bg-[#343E52]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                      prefetchEnabled ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
              {prefetchEnabled && prefetchHintOn && usagePanelOpen && (
                <p id="prefetch-hint" role="status" data-i18n className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                  {t('prefetch_hint')}
                </p>
              )}
              <div className={`flex items-center justify-between gap-3 transition-opacity ${prefetchEnabled ? '' : 'opacity-50'}`}>
                <span data-i18n className="text-sm leading-5 text-slate-800 dark:text-slate-100">{t('prefetch_count')}</span>
                <span className="relative inline-flex shrink-0">
                  <select
                    id="prefetch-count"
                    aria-label={t('prefetch_count')}
                    value={prefetchCount}
                    disabled={!prefetchEnabled}
                    onChange={(e) => setPrefetchCount(Number(e.target.value))}
                    className="appearance-none ps-2 pe-8 py-1 text-sm tabular-nums rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#1E1F20] text-slate-800 dark:text-slate-100 enabled:cursor-pointer disabled:cursor-default"
                  >
                    {Array.from({ length: PREFETCH_MAX - PREFETCH_MIN + 1 }, (_, i) => PREFETCH_MIN + i).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <ChevronDown aria-hidden="true" className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 size-3.5" />
                </span>
              </div>
              {/* Only the provider that is actually in use can send the key; a card that is merely being configured cannot. */}
              {providerAcceptsStringKey(getActiveProvider().type) && (
                <>
                  <button
                    id="string-key-toggle"
                    type="button"
                    role="switch"
                    aria-checked={stringKeyEnabled}
                    onClick={() => {
                      setStringKeyEnabled(!stringKeyEnabled);
                      setStringKeyHintOn(!stringKeyEnabled);
                    }}
                    className="flex items-center justify-between gap-3 cursor-pointer select-none text-start"
                  >
                    <span data-i18n className="text-sm leading-5 text-slate-800 dark:text-slate-100">{t('string_key_toggle')}</span>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                        stringKeyEnabled ? 'bg-[#1EB996]' : 'bg-slate-300 dark:bg-[#343E52]'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                          stringKeyEnabled ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </span>
                  </button>
                  {stringKeyEnabled && stringKeyHintOn && usagePanelOpen && (
                    <p id="string-key-hint" role="status" data-i18n className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                      {t('string_key_hint')}
                    </p>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={openUsagePanel}
                className="mt-0.5 flex items-center justify-between gap-2 border-t border-slate-200/80 dark:border-[#2A3244] pt-2.5 text-xs text-[#1EB996] cursor-pointer text-start"
              >
                <span data-i18n>{t('usage_view_today')}</span>
                <ChevronRight className="w-4 h-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
              </button>
            </div>
          )}

          {providersPanelOpen && (
            <div className="p-3 flex flex-col gap-3 border-t border-slate-200/80 dark:border-[#2A3244]">
              {gtxDown && (
                <p data-i18n
                  role="status"
                  className="text-[11px] leading-snug rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 px-2.5 py-2"
                >
                  {t('the_free_google_engine_is')}
                </p>
              )}

              {/* Providers Selection List */}
              <div className="flex flex-col gap-1.5">
                <span data-i18n className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 px-1">
                  {t('select_provider_for_suggest')}
                </span>

                <div className="flex flex-col gap-1.5 pe-0.5">
                  {providersList.map((prov) => (
                    <ProviderListItem
                      key={prov.id}
                      provider={prov}
                      label={providerLabel(prov)}
                      isSelected={prov.id === selectedProviderId}
                      isEditing={editingProviderId === prov.id}
                      runtimeError={providerRuntimeErrors.get(prov.id)}
                      onSelect={() => handleSelectProvider(prov.id)}
                      onToggleEdit={() => setEditingProviderId((id) => (id === prov.id ? null : prov.id))}
                      onCloseEdit={() => setEditingProviderId(null)}
                      onDelete={() => setProviderToDelete(prov)}
                      refresh={refresh}
                      targetLang={targetLang}
                    />
                  ))}
                </div>
              </div>

              {/* Toggle Add Custom API Key Section */}
              <div className="pt-2 border-t border-slate-200/70 dark:border-[#262E3E] flex flex-col gap-2.5">
                <button
                  id="drawer-toggle-add-apikey-btn"
                  type="button"
                  onClick={() => setShowAddKeyForm((open) => !open)}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-200/70 hover:bg-slate-200 dark:bg-[#252D3D] dark:hover:bg-[#2D374B] text-slate-800 dark:text-slate-200 text-xs font-semibold transition cursor-pointer shrink-0"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#1EB996]" />
                  <span data-i18n>
                    {t('add_translator_api_key')}
                  </span>
                  <Plus
                    className={`w-3.5 h-3.5 transition-transform ${
                      showAddKeyForm ? 'rotate-45' : ''
                    }`}
                  />
                </button>

                <AddProviderForm
                  open={showAddKeyForm}
                  isAr={isAr}
                  targetLang={targetLang}
                  onAdded={(id) => { refresh(); setSelectedProviderId(id); }}
                />
              </div>
            </div>
          )}
        </div>

        {!providersPanelOpen && (
          <ActiveProviderControls activeProviderObj={activeProviderObj} refresh={refresh} targetLang={targetLang} />
        )}
      {providerToDelete && (
        <DeleteProviderDialog
          provider={providerToDelete}
          onCancel={() => setProviderToDelete(null)}
          onConfirm={handleConfirmDeleteProvider}
        />
      )}
    </>
  );
};
