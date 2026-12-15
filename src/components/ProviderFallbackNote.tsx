import React, { useSyncExternalStore } from 'react';
import { Info, X } from 'lucide-react';
import { useT } from '../i18n/i18n';
import {
  dismissProviderFallback,
  getProviderFallbackNotice,
  subscribeProviderFallback,
} from '../utils/translation/providerFallbackNotice';

/**
 * Inline note shown once per session: the text was not translated by the provider the user chose,
 * and a free engine answered instead. Dismissible, and it never comes back this session.
 */
export const ProviderFallbackNote: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { t, lang } = useT();
  const notice = useSyncExternalStore(
    subscribeProviderFallback,
    getProviderFallbackNotice,
    getProviderFallbackNotice
  );
  if (!notice) return null;
  // A build with no translation server could not even ask the provider: that is its own note, and it says
  // why the provider did not answer instead of naming the engines that took the text.
  if (notice.reason === 'no-server') {
    return (
      <div
        role="note"
        data-testid="provider-unavailable-note"
        className={`flex items-center gap-2 rounded-2xl border border-amber-300/70 bg-amber-50 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 shrink-0 ${className}`}
      >
        <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span dir="auto" className="flex-1 min-w-0 leading-snug">
          {t('provider_unavailable_note', notice.providerName)}
        </span>
        <button
          type="button"
          aria-label={t('dismiss_note')}
          onClick={dismissProviderFallback}
          className="shrink-0 rounded-full p-1 text-amber-700 hover:bg-black/10 dark:text-amber-300 dark:hover:bg-white/10 cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    );
  }
  const names = notice.engines.map((engine) => t(engine === 'google' ? 'google_translate' : 'mymemory_tm'));
  const engineList = names.join(lang === 'ar' ? ' و' : ' and ');
  return (
    <div
      role="note"
      className={`flex items-center gap-2 rounded-2xl border border-amber-300/70 bg-amber-50 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 shrink-0 ${className}`}
    >
      <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span dir="auto" className="flex-1 min-w-0 leading-snug">
        {t('provider_fallback_note', notice.providerName, engineList)}
      </span>
      <button
        type="button"
        aria-label={t('dismiss_note')}
        onClick={dismissProviderFallback}
        className="shrink-0 rounded-full p-1 text-amber-700 hover:bg-black/10 dark:text-amber-300 dark:hover:bg-white/10 cursor-pointer"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
};
