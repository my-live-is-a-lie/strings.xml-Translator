import React, { useSyncExternalStore } from 'react';
import { AlertTriangle } from 'lucide-react';
import { getEngineLoadFailed, subscribeEngineLoadFailed } from '../utils/translation/engineLoadNotice';
import { useT } from '../i18n/i18n';

/**
 * Says that the translation engine itself did not arrive, and offers the reload that brings it.
 *
 * This is the one failure the app cannot retry its way out of: a tab left open across a deploy asks for a
 * chunk the new build does not have. The banner is explicit that the work on screen is not the problem, so
 * nobody goes looking for a broken key or a broken file.
 */
export const EngineLoadWarning: React.FC = () => {
  const failed = useSyncExternalStore(subscribeEngineLoadFailed, getEngineLoadFailed);
  const { t } = useT();
  if (!failed) return null;

  return (
    <div
      role="alert"
      className="shrink-0 flex items-center gap-2 border-b border-amber-300/70 bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-200"
    >
      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span data-i18n="engine_load_failed" className="min-w-0 flex-1">
        {t('engine_load_failed')}
      </span>
      <button
        type="button"
        id="engine-load-warning-reload"
        onClick={() => window.location.reload()}
        className="shrink-0 cursor-pointer rounded-lg border border-amber-400/80 bg-amber-100 px-2.5 py-1 text-[11px] font-medium text-amber-900 transition hover:bg-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-amber-500/40 dark:bg-amber-900/40 dark:text-amber-100 dark:hover:bg-amber-900/70"
      >
        {t('reload_app')}
      </button>
    </div>
  );
};
