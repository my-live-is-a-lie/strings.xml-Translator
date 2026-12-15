import React, { useEffect, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { useT } from '../../i18n/i18n';
import { probeTranslationServer, providerNeedsServer, type ServerState } from '../../utils/translation/serverCapability';

/**
 * Says, where the key is entered, that this build cannot run a provider which needs the translation server -
 * and says it only when the build really has none. A provider that runs in the browser (Gemini, the free
 * engines) and a build with a working server show nothing; an answer we could not get shows a quiet line
 * instead of a claim about the build.
 */
export const ServerNeededNote: React.FC<{ engine: string; className?: string }> = ({ engine, className = '' }) => {
  const { t } = useT();
  const needed = providerNeedsServer(engine);
  // The answer belongs to the engine it was asked for: switching engines shows nothing until the new answer
  // arrives, instead of the previous provider's warning.
  const [answer, setAnswer] = useState<{ engine: string; state: ServerState } | null>(null);
  const state = answer && answer.engine === engine ? answer.state : null;

  // Only a provider that needs the server is probed, and the answer arrives asynchronously: nothing is set
  // while the effect runs, so a form opening stays one render.
  useEffect(() => {
    if (!needed) return;
    let live = true;
    void probeTranslationServer().then((state) => {
      if (live) setAnswer({ engine, state });
    });
    return () => {
      live = false;
    };
  }, [needed, engine]);

  if (!needed || state === null || state === 'server') return null;

  if (state === 'unknown') {
    return (
      <div
        role="note"
        data-testid="server-needed-unknown"
        className={`flex items-start gap-2 rounded-xl border border-slate-300/70 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-600/40 dark:bg-white/5 dark:text-slate-300 ${className}`}
      >
        <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span dir="auto" className="flex-1 min-w-0 leading-snug">
          {t('provider_server_unconfirmed')}
        </span>
      </div>
    );
  }

  return (
    <div
      role="note"
      data-testid="server-needed-warning"
      className={`flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 ${className}`}
    >
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span dir="auto" className="flex-1 min-w-0 leading-snug">
        <strong className="font-semibold">{t('provider_needs_server_title')}</strong> {t('provider_needs_server_body')}
      </span>
    </div>
  );
};
