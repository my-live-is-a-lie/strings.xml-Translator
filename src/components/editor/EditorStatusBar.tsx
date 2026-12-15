// The row under the translation box: the LTR/RTL pill, the copy and paste buttons, and the undo/redo pair.
// It shows state and calls back; everything it needs comes in as a prop, so the editor's own file stays
// shorter without the markup changing by a pixel.
import React from 'react';
import { Copy, Check, Clipboard, Undo2, Redo2 } from 'lucide-react';

export const EditorStatusBar: React.FC<{
  t: (key: string, ...args: unknown[]) => string;
  isAr: boolean;
  direction: 'ltr' | 'rtl';
  changeDirection: (next: 'ltr' | 'rtl') => void;
  copiedTarget: boolean;
  handleCopyTarget: () => void;
  isInteractingWithToolbarOrPasteRef: React.MutableRefObject<boolean>;
  handlePasteTarget: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  handleEditorUndo: () => void;
  handleEditorRedo: () => void;
  effectiveCanUndo: boolean;
  effectiveCanRedo: boolean;
  effectiveUndoCount: number;
  effectiveRedoCount: number;
}> = ({
  t,
  isAr,
  direction,
  changeDirection,
  copiedTarget,
  handleCopyTarget,
  isInteractingWithToolbarOrPasteRef,
  handlePasteTarget,
  onUndo,
  onRedo,
  handleEditorUndo,
  handleEditorRedo,
  effectiveCanUndo,
  effectiveCanRedo,
  effectiveUndoCount,
  effectiveRedoCount,
}) => (
  <>
            {/* Below-Textarea Status Bar */}
            <div dir="ltr" className="flex items-center justify-between gap-2 pt-0.5 text-xs flex-wrap">
              {/* Left: LTR / RTL Pill Switcher & Copy/Paste Buttons */}
              <div className="flex items-center gap-1.5">
                <div className="flex items-center bg-slate-100 dark:bg-[#171D27] border border-slate-200/80 dark:border-transparent rounded-lg p-0.5 select-none">
                  {/* LTR Button */}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => changeDirection('ltr')}
                    className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition ${
                      direction === 'ltr'
                        ? 'bg-white dark:bg-[#1C2534] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>LTR</span>
                    <span
                      className={`w-3 h-3 rounded-full border flex items-center justify-center ${
                        direction === 'ltr'
                          ? 'border-[#1EB996] bg-[#1EB996]/20'
                          : 'border-slate-400 dark:border-slate-500'
                      }`}
                    >
                      {direction === 'ltr' && <span className="w-1 h-1 rounded-full bg-[#1EB996]" />}
                    </span>
                  </button>

                  {/* RTL Button */}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => changeDirection('rtl')}
                    className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition ${
                      direction === 'rtl'
                        ? 'bg-white dark:bg-[#1C2534] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>RTL</span>
                    <span
                      className={`w-3 h-3 rounded-full border flex items-center justify-center ${
                        direction === 'rtl'
                          ? 'border-[#1EB996] bg-[#1EB996]/20'
                          : 'border-slate-400 dark:border-slate-500'
                      }`}
                    >
                      {direction === 'rtl' && <span className="w-1 h-1 rounded-full bg-[#1EB996]" />}
                    </span>
                  </button>
                </div>

                {/* Copy & Paste Icon Buttons */}
                <button
                  id="copy-target-text-btn"
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleCopyTarget}
                  title={t('copy_translation_text')}
                  aria-label={t('copy_translation_text')}
                  className="p-1.5 rounded-lg hover:bg-slate-200/90 dark:hover:bg-[#202A3A] active:bg-slate-300 dark:active:bg-[#263246] text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition cursor-pointer flex items-center justify-center focus:outline-none"
                >
                  {copiedTarget ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  id="paste-target-text-btn"
                  type="button"
                  onPointerDown={() => {
                    isInteractingWithToolbarOrPasteRef.current = true;
                  }}
                  onTouchStart={() => {
                    isInteractingWithToolbarOrPasteRef.current = true;
                  }}
                  onMouseDown={(e) => {
                    isInteractingWithToolbarOrPasteRef.current = true;
                    e.preventDefault();
                  }}
                  onClick={() => {
                    void handlePasteTarget();
                  }}
                  title={t('paste_from_clipboard')}
                  aria-label={t('paste_from_clipboard')}
                  className="p-1.5 rounded-lg hover:bg-slate-200/90 dark:hover:bg-[#202A3A] active:bg-slate-300 dark:active:bg-[#263246] text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition cursor-pointer flex items-center justify-center focus:outline-none"
                >
                  <Clipboard className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Far Right: Bigger Undo / Redo Buttons */}
              {onUndo && onRedo && (
                <div className="inline-flex items-center bg-slate-100 dark:bg-[#171D27] border border-slate-200/80 dark:border-transparent rounded-xl p-1 select-none gap-0.5 ms-auto">
                  <button
                    id="editor-undo-btn"
                    type="button"
                    onClick={handleEditorUndo}
                    disabled={!effectiveCanUndo}
                    className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-[#202A3A] disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
                    title={
                      isAr
                        ? `تراجع عن التعديل (Ctrl+Z)${effectiveUndoCount > 0 ? ` — ${effectiveUndoCount}` : ''}`
                        : `Undo edit (Ctrl+Z)${effectiveUndoCount > 0 ? ` — ${effectiveUndoCount}` : ''}`
                    }
                    aria-label="Undo"
                  >
                    <Undo2 className="w-4 h-4 text-[#1EB996] rtl:-scale-x-100" />
                  </button>
                  <div className="w-px h-4 bg-slate-300 dark:bg-[#2B3544]" />
                  <button
                    id="editor-redo-btn"
                    type="button"
                    onClick={handleEditorRedo}
                    disabled={!effectiveCanRedo}
                    className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-[#202A3A] disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
                    title={
                      isAr
                        ? `إعادة التعديل (Ctrl+Y)${effectiveRedoCount > 0 ? ` — ${effectiveRedoCount}` : ''}`
                        : `Redo edit (Ctrl+Y)${effectiveRedoCount > 0 ? ` — ${effectiveRedoCount}` : ''}`
                    }
                    aria-label="Redo"
                  >
                    <Redo2 className="w-4 h-4 text-[#1EB996] rtl:-scale-x-100" />
                  </button>
                </div>
              )}
            </div>
  </>
);
