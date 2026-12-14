import React, { useSyncExternalStore } from 'react';
import { AlertTriangle } from 'lucide-react';
import { getSaveHealth, subscribeSaveHealth } from '../utils/storage/storage';
import { useT } from '../i18n/i18n';

/**
 * Says in plain words that the work on screen is not reaching storage.
 *
 * It appears only after a write failed in both layers, stays while that is still true, and leaves by itself as
 * soon as a write goes through. The state it reads is the set of keys that are still failing, so one small write
 * that succeeds cannot blink the warning off while the project itself is still unsaved.
 */
export const StorageWarning: React.FC = () => {
  const health = useSyncExternalStore(subscribeSaveHealth, getSaveHealth);
  const { t } = useT();
  if (health !== 'failed') return null;
  return (
    <div
      role="alert"
      className="shrink-0 flex items-start gap-2 border-b border-amber-300/70 bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-200"
    >
      <AlertTriangle className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
      <span data-i18n="storage_not_saved" className="min-w-0 flex-1">
        {t('storage_not_saved')}
      </span>
    </div>
  );
};
