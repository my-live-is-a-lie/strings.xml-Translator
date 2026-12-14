// The expanded preview: the same panel laid over the dialog's body, with the jump arrows at the bottom left
// and the collapse handle at the bottom centre. It draws state it is given and calls back; the panel's own
// measurements stay in the dialog that owns them.
import React from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Maximize2, Minimize2, Search, TriangleAlert, X } from 'lucide-react';
import type { SearchHit } from '../../utils/xml/previewLines';
import { PreviewCodeRow, OVERLAY_EASE, OVERLAY_MS } from './preview';
import type { PreviewRowData } from './preview';
import type { PreviewIssue, OverlayRect } from './overlayGeometry';
import { CONTROL_GAP, GUTTER_INSET, HIT_AREA, MIN_NOTE_WIDTH, STRIP_H, STRIP_IN_DELAY, STRIP_MS } from './overlayGeometry';

type RowWindow = { start: number; end: number; top: number; bottom: number };
export type ExportSaveState = 'idle' | 'working' | 'documents' | 'download' | 'error' | 'share-error';

export const PreviewOverlay: React.FC<{
  t: (key: string, ...args: unknown[]) => string;
  overlayOpen: boolean;
  overlayRect: OverlayRect | null;
  overlayRef: React.RefObject<HTMLDivElement | null>;
  overlayPanelRef: React.RefObject<HTMLDivElement | null>;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  overlayAnimating: boolean;
  overlayRowInset: number;
  backdropShown: boolean;
  controlsShown: boolean;
  stripOpen: boolean;
  iconExpanded: boolean;
  gutterShown: boolean;
  gutterW: number;
  charW: number;
  codeInset: number;
  codeWidth: number;
  lineH: number;
  reduceMotion: boolean;
  rows: PreviewRowData[];
  previewIssues: PreviewIssue[];
  hitsByLine: Map<number, SearchHit[]>;
  searchHits: SearchHit[];
  activeHit: number;
  searchActive: boolean;
  searchNav: boolean;
  searchOpen: boolean;
  searchPos: number;
  errorNav: boolean;
  errorPos: number;
  expandedWindow: RowWindow;
  expandedScrolling: boolean;
  expandedBox: { width: number; height: number };
  copied: boolean;
  closeOverlay: () => void;
  handleCopy: () => void;
  handleExpandedScroll: () => void;
  handleOverlayTransitionEnd: (e: React.TransitionEvent<HTMLDivElement>) => void;
  onHandleDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onHandleMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onHandleUp: (e: React.PointerEvent<HTMLButtonElement>) => void;
  runSearch: () => void;
  stepError: (dir: 1 | -1) => void;
  stepSearch: (dir: 1 | -1) => void;
  toggleErrorNav: () => void;
  toggleSearch: () => void;
  scrollExpandedTo: (where: 'start' | 'end') => void;
}> = ({
  t, overlayOpen, overlayRect, overlayRef, overlayPanelRef, searchInputRef, overlayAnimating,
  overlayRowInset, backdropShown, controlsShown, stripOpen, iconExpanded, gutterShown, gutterW, charW,
  codeInset, codeWidth, lineH, reduceMotion, rows, previewIssues, hitsByLine, searchHits, activeHit,
  searchActive, searchNav, searchOpen, searchPos, errorNav, errorPos, expandedWindow, expandedScrolling,
  expandedBox, copied, closeOverlay, handleCopy, handleExpandedScroll, handleOverlayTransitionEnd,
  onHandleDown, onHandleMove, onHandleUp, runSearch, stepError, stepSearch, toggleErrorNav, toggleSearch,
  scrollExpandedTo
}) => (
  <>
        {/* Expanded preview: the same panel laid over the body, between the dialog's header and its
            footer, with the two jump arrows at the bottom left and the collapse handle at the
            bottom centre. */}
        {overlayOpen && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 bg-white dark:bg-[#1E1F20]"
            style={{
              opacity: backdropShown ? 1 : 0,
              transition: reduceMotion ? 'none' : `opacity ${OVERLAY_MS}ms ${OVERLAY_EASE}`,
            }}
          />
        )}
        {overlayOpen && overlayRect && (
          <div
            id="export-preview-overlay"
            ref={overlayRef}
            onTransitionEnd={handleOverlayTransitionEnd}
            className="absolute z-30 flex flex-col bg-white dark:bg-[#1E1F20]"
            style={{
              top: overlayRect.top,
              left: overlayRect.left,
              width: overlayRect.width,
              height: overlayRect.height,
              transition: overlayAnimating
                ? `top ${OVERLAY_MS}ms ${OVERLAY_EASE}, left ${OVERLAY_MS}ms ${OVERLAY_EASE}, width ${OVERLAY_MS}ms ${OVERLAY_EASE}, height ${OVERLAY_MS}ms ${OVERLAY_EASE}`
                : 'none',
            }}
          >
            <div
              className="flex shrink-0 items-center justify-between pb-1.5 text-xs text-slate-600 dark:text-slate-400"
              style={{
                marginInline: Math.max(0, overlayRowInset - overlayRect.left),
                transition: overlayAnimating
                  ? `margin-inline ${OVERLAY_MS}ms ${OVERLAY_EASE}`
                  : 'none',
              }}
            >
              {searchOpen ? (
                <div
                  className="flex min-w-0 flex-1 items-center gap-2 border-b border-slate-300 pb-0.5 dark:border-slate-600"
                  style={{ marginInlineEnd: CONTROL_GAP }}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {/* The run button sits at the far end of the bar from the X, so the two are never
                        under the same finger. */}
                    <button
                      type="button"
                      id="export-preview-search-run"
                      onClick={runSearch}
                      aria-label={t('run_search')}
                      title={t('run_search')}
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-[#0B57D0] dark:hover:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                    >
                      <Search className="h-3.5 w-3.5" />
                    </button>
                    <input
                      ref={searchInputRef}
                      id="export-preview-search-input"
                      type="text"
                      inputMode="search"
                      dir="auto"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t('search_in_preview_placeholder')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          runSearch();
                        }
                      }}
                      className="min-w-0 flex-1 bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400 dark:text-slate-200"
                    />
                  </div>
                  {/* The X sits inside the same underline as the field, so the rule runs the whole
                      width of the search row and stops before the panel's own buttons. */}
                  <button
                    type="button"
                    id="export-preview-search-btn-expanded"
                    onClick={toggleSearch}
                    aria-pressed
                    aria-label={t('clear_search')}
                    title={t('clear_search')}
                    className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <span data-i18n className="font-semibold text-slate-700 dark:text-slate-300">
                  {t('live_preview')}
                </span>
              )}
              <div className="flex items-center" style={{ gap: CONTROL_GAP }}>
                {!searchOpen && (
                  <button
                    type="button"
                    id="export-preview-search-btn-expanded"
                    onClick={toggleSearch}
                    aria-label={t('search_in_preview')}
                    title={t('search_in_preview')}
                    className={`inline-flex h-3.5 w-3.5 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  id="export-preview-collapse-btn"
                  onClick={closeOverlay}
                  aria-label={t('collapse_preview')}
                  title={t('collapse_preview')}
                  className={`relative inline-flex h-3.5 w-3.5 items-center justify-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                >
                  <Maximize2
                    className={`absolute inset-0 h-3.5 w-3.5${reduceMotion ? '' : ' transition-all duration-200'} ${iconExpanded ? 'rotate-90 scale-50 opacity-0' : 'rotate-0 scale-100 opacity-100'}`}
                  />
                  <Minimize2
                    className={`absolute inset-0 h-3.5 w-3.5${reduceMotion ? '' : ' transition-all duration-200'} ${iconExpanded ? 'rotate-0 scale-100 opacity-100' : '-rotate-90 scale-50 opacity-0'}`}
                  />
                </button>
                <button
                  type="button"
                  id="export-preview-copy-btn-expanded"
                  onClick={handleCopy}
                  aria-label={copied ? t('copied') : t('copy_raw_xml')}
                  title={copied ? t('copied') : t('copy_raw_xml')}
                  className={`inline-flex items-center text-[#0B57D0] dark:text-[#A8C7FA] cursor-pointer ${HIT_AREA}`}
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div
              id="export-preview-expanded"
              dir="ltr"
              className="xml-preview flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border"
            >
              {/* The scrolling area ends above the control strip, so the jump arrows and the handle
                  never sit on a line of code or on a line number at any scroll position. */}
              <div
                id="export-preview-scroller"
                ref={overlayPanelRef}
                tabIndex={0}
                role="region"
                aria-label={t('xml_preview')}
                onScroll={handleExpandedScroll}
                // The code's left edge has to stay on one x for the whole motion: the layer's own
                // left edge travels from the squeezed panel's inset out to the body's edge while the
                // number column grows beside the code, so the padding takes back exactly what those
                // two add, on the same curve. No scroll anchoring either: while the layer shrinks the
                // browser would keep the code pinned to the bottom and slide it up under the panel.
                style={{
                  paddingLeft: gutterShown ? GUTTER_INSET : codeInset,
                  overflowAnchor: 'none',
                  transition: overlayAnimating ? `padding-left ${OVERLAY_MS}ms ${OVERLAY_EASE}` : 'none',
                }}
                className={`xml-preview flex-1 min-h-0 overflow-x-auto overflow-y-auto p-4 pb-2 font-mono text-[11px] leading-relaxed select-all${expandedScrolling ? ' is-scrolling' : ''}`}
              >
                <div
                  data-preview-content="1"
                  className="w-max"
                  dir="ltr"
                  style={codeWidth > 0 ? { minWidth: gutterW + codeWidth } : undefined}
                >
                  {expandedWindow.top > 0 && (
                    <div aria-hidden="true" data-preview-spacer="top" style={{ height: expandedWindow.top }} />
                  )}
                  {rows.slice(expandedWindow.start, expandedWindow.end).map((row) => {
                    const rowHits = hitsByLine.get(row.index);
                    return (
                      <PreviewCodeRow
                        key={row.index}
                        row={row}
                        gutterW={gutterW}
                        gutterShown={gutterShown}
                        animating={overlayAnimating}
                        hits={rowHits}
                        // Only a row that carries a hit needs to know which one is current: the
                        // others keep their props, so stepping through hits redraws two rows.
                        activeHit={rowHits ? activeHit : -1}
                        current={errorNav && previewIssues[errorPos]?.line === row.index}
                        lineH={lineH}
                        indent={row.indent * charW}
                        noteWidth={Math.max(
                          MIN_NOTE_WIDTH,
                          expandedBox.width - (gutterShown ? GUTTER_INSET : codeInset) - gutterW - 16
                        )}
                      />
                    );
                  })}
                  {expandedWindow.bottom > 0 && (
                    <div aria-hidden="true" data-preview-spacer="bottom" style={{ height: expandedWindow.bottom }} />
                  )}
                </div>
              </div>

              <div
                dir="ltr"
                className="relative flex shrink-0 items-center justify-between overflow-hidden px-2"
                style={{
                  height: stripOpen ? STRIP_H : 0,
                  opacity: controlsShown ? 1 : 0,
                  transform: controlsShown ? 'translateY(0)' : 'translateY(8px)',
                  transition: overlayAnimating
                    ? `height ${OVERLAY_MS}ms ${OVERLAY_EASE}, opacity ${STRIP_MS}ms ${OVERLAY_EASE} ${controlsShown ? STRIP_IN_DELAY : 0}ms, transform ${STRIP_MS}ms ${OVERLAY_EASE} ${controlsShown ? STRIP_IN_DELAY : 0}ms`
                    : 'none',
                }}
              >
                <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  id="export-preview-top"
                  onClick={() => (searchNav ? stepSearch(-1) : errorNav ? stepError(-1) : scrollExpandedTo('start'))}
                  aria-label={t(searchNav ? 'go_to_previous_result' : errorNav ? 'go_to_previous_error' : 'scroll_preview_to_start')}
                  title={t(searchNav ? 'go_to_previous_result' : errorNav ? 'go_to_previous_error' : 'scroll_preview_to_start')}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-white/10 cursor-pointer"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  id="export-preview-bottom"
                  onClick={() => (searchNav ? stepSearch(1) : errorNav ? stepError(1) : scrollExpandedTo('end'))}
                  aria-label={t(searchNav ? 'go_to_next_result' : errorNav ? 'go_to_next_error' : 'scroll_preview_to_end')}
                  title={t(searchNav ? 'go_to_next_result' : errorNav ? 'go_to_next_error' : 'scroll_preview_to_end')}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-white/10 cursor-pointer"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
                {searchActive ? (
                  <span
                    id="export-preview-search-pos"
                    role="status"
                    aria-live="polite"
                    className="ms-1 text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-200"
                  >
                    {searchNav ? searchPos + 1 : 0}/{searchHits.length}
                  </span>
                ) : errorNav && previewIssues.length > 0 ? (
                  <span
                    id="export-preview-error-pos"
                    className="ms-1 text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-200"
                  >
                    {errorPos + 1}/{previewIssues.length}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                id="export-preview-handle"
                aria-label={t('drag_handle_to_collapse')}
                title={t('drag_handle_to_collapse')}
                onPointerDown={onHandleDown}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={onHandleUp}
                className="absolute left-1/2 flex h-6 w-16 -translate-x-1/2 touch-none items-center justify-center cursor-grab active:cursor-grabbing"
              >
                <span className="h-1 w-[22px] rounded-full bg-slate-400 dark:bg-white" />
              </button>
              {previewIssues.length > 0 && !searchActive && (
                <div className="flex items-center gap-2">
                  <span
                    id="export-preview-error-count"
                    className="text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-200"
                  >
                    {previewIssues.length}
                  </span>
                  <button
                    type="button"
                    id="export-preview-errors-btn"
                    aria-pressed={errorNav}
                    aria-label={t('preview_errors')}
                    title={t('preview_errors')}
                    onClick={toggleErrorNav}
                    className="inline-flex h-6 w-6 items-center justify-center cursor-pointer"
                  >
                    <span
                      className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] border ${
                        errorNav ? 'border-red-600/80' : 'border-transparent'
                      }`}
                    >
                      <TriangleAlert className="h-3 w-3 text-red-600" aria-hidden="true" />
                    </span>
                  </button>
                </div>
              )}
              </div>
            </div>
          </div>
        )}
  </>
);
