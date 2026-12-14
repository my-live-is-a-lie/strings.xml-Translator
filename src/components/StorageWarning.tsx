import React, { useState, useSyncExternalStore } from 'react';
import { AlertTriangle } from 'lucide-react';
import { getSaveHealth, subscribeSaveHealth } from '../utils/storage/storage';
import { useT } from '../i18n/i18n';

interface Props {
  /** Saves a copy of the work somewhere the app cannot lose it. The banner only offers it while saving fails. */
  onSaveCopy?: () => Promise<void>;
}

/**
 * Says in plain words that the work on screen is not reaching storage.
 *
 * It appears only after a write failed in both layers, stays while that is still true, and leaves by itself as
 * soon as a write goes through. The state it reads is the set of keys that are still failing, so one small write
 * that succeeds cannot blink the warning off while the project itself is still unsaved.
 */
export const StorageWarning: React.FC<Props> = ({ onSaveCopy }) => {
  const health = useSyncExternalStore(subscribeSaveHealth, getSaveHealth);
  const { t } = useT();
  const [copyState, setCopyState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  // The component stays mounted while it renders nothing, so an old "saved" must not greet a new outage:
  // both the end of one outage and the start of the next put the button back to its neutral state.
  const [seenHealth, setSeenHealth] = useState(health);
  if (seenHealth !== health) {
    setSeenHealth(health);
    setCopyState('idle');
  }
  if (health !== 'failed') return null;

  const saveCopy = async () => {
    if (!onSaveCopy || copyState === 'saving') return;
    setCopyState('saving');
    try {
      await onSaveCopy();
      setCopyState('saved');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <div
      role="alert"
      className="shrink-0 flex items-center gap-2 border-b border-amber-300/70 bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-200"
    >
      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span data-i18n="storage_not_saved" className="min-w-0 flex-1">
        {t('storage_not_saved')}
      </span>
      {(copyState === 'saved' || copyState === 'failed') && (
        <span role="status" data-i18n={copyState === 'saved' ? 'copy_saved' : 'copy_save_failed'} className="shrink-0 text-[11px]">
          {t(copyState === 'saved' ? 'copy_saved' : 'copy_save_failed')}
        </span>
      )}
      {onSaveCopy && (
        <button
          type="button"
          id="storage-warning-save-copy"
          onClick={() => void saveCopy()}
          disabled={copyState === 'saving'}
          className="shrink-0 cursor-pointer rounded-lg border border-amber-400/80 bg-amber-100 px-2.5 py-1 text-[11px] font-medium text-amber-900 transition hover:bg-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:cursor-default disabled:opacity-60 dark:border-amber-500/40 dark:bg-amber-900/40 dark:text-amber-100 dark:hover:bg-amber-900/70"
        >
          {t('save_a_copy')}
        </button>
      )}
    </div>
  );
};
