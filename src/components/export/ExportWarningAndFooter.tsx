// Two pieces of the export dialog that only show state and call back: the warning that holds the download
// until the user accepts the risk, and the footer that copies, shares or saves. They take everything as props,
// so the dialog's own file is shorter and the markup is the one that was there.
import React from 'react';
import { ShieldAlert, ChevronDown, Copy, Check, Share2, Download } from 'lucide-react';

export type ExportSaveState = 'idle' | 'working' | 'documents' | 'download' | 'error' | 'share-error';

export const ExportWarning: React.FC<{
  t: (key: string, ...args: unknown[]) => string;
  isAr: boolean;
  overlayOpen: boolean;
  warningExpanded: boolean;
  setWarningExpanded: (updater: (v: boolean) => boolean) => void;
  blockingIssues: Array<{ id: string; itemName: string; messageAr: string; messageEn: string }>;
  allowBroken: boolean;
  setAllowBroken: (v: boolean) => void;
}> = ({ t, isAr, overlayOpen, warningExpanded, setWarningExpanded, blockingIssues, allowBroken, setAllowBroken }) => (
  <>
        {blockingIssues.length > 0 && (
          <div
            role="alert"
            inert={overlayOpen}
            className="mx-6 mt-4 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"
          >
            <button
              type="button"
              onClick={() => setWarningExpanded((v) => !v)}
              aria-expanded={warningExpanded}
              className="w-full flex items-center justify-between gap-2 font-semibold cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span data-i18n>
                  {t('placeholder_tag_error_s_may', blockingIssues.length)}
                </span>
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 transition-transform ${warningExpanded ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
            {warningExpanded && (
              <>
                <ul className="mt-2 space-y-0.5 ps-5 list-disc">
                  {blockingIssues.slice(0, 5).map((iss) => (
                    <li key={iss.id}>
                      <span className="font-mono">{iss.itemName}</span>: {isAr ? iss.messageAr : iss.messageEn}
                    </li>
                  ))}
                  {blockingIssues.length > 5 && (
                    <li data-i18n>{t('and_more', blockingIssues.length - 5)}</li>
                  )}
                </ul>
                <label className="mt-2 flex items-center gap-2 cursor-pointer select-none">
                  <input
                    id="export-allow-broken"
                    type="checkbox"
                    checked={allowBroken}
                    onChange={(e) => setAllowBroken(e.target.checked)}
                    className="w-4 h-4 accent-rose-600"
                  />
                  <span data-i18n>{t('i_understand_the_risk_export')}</span>
                </label>
              </>
            )}
          </div>
        )}

  </>
);

export const ExportFooter: React.FC<{
  t: (key: string, ...args: unknown[]) => string;
  tb: (key: string, ...args: unknown[]) => string;
  onClose: () => void;
  saveState: ExportSaveState;
  zipName: string;
  copied: boolean;
  handleCopy: () => void;
  exportBlocked: boolean;
  handleShare: () => void;
  handleDownload: () => void;
}> = ({ t, tb, onClose, saveState, zipName, copied, handleCopy, exportBlocked, handleShare, handleDownload }) => (
  <>

        <div className="p-6 pt-4">
          {(saveState === 'documents' || saveState === 'download' || saveState === 'error' || saveState === 'share-error') && (
            <p
              role="status"
              className={`mb-2 text-xs ${
                saveState === 'error' || saveState === 'share-error' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {saveState === 'documents' && t('saved_to_documents', zipName)}
              {saveState === 'download' && t('downloaded_zip', zipName)}
              {saveState === 'error' && t('could_not_save_zip')}
              {saveState === 'share-error' && t('could_not_share_zip')}
            </p>
          )}
          <div className="flex items-center justify-between">
            <button
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
            >
              {tb('close')}
            </button>

            <div className="flex items-center gap-2">
              <button
                id="export-copy-btn"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition cursor-pointer m3-state-layer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>
                  {copied
                    ? t('copied_2')
                    : t('copy_xml')}
                </span>
              </button>
              <button
                onClick={handleShare}
                disabled={exportBlocked || saveState === 'working'}
                id="export-share-btn"
                aria-label={t('share')}
                title={t('share')}
                className="disabled:opacity-40 disabled:pointer-events-none inline-flex items-center justify-center w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition cursor-pointer m3-state-layer"
              >
                <Share2 className="w-4 h-4" />
              </button>
              <button
                onClick={handleDownload}
                disabled={exportBlocked || saveState === 'working'}
                aria-disabled={exportBlocked || saveState === 'working'}
                id="export-save-btn"
                className="disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:hover:bg-[#82AAFA] text-white dark:text-[#062E6F] text-xs font-semibold shadow-xs transition cursor-pointer m3-state-layer"
              >
                <Download className="w-4 h-4" />
                <span data-i18n>{t('save')}</span>
              </button>
            </div>
          </div>
        </div>
  </>
);
