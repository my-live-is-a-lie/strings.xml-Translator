import React, { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect } from 'react';
import {
  Search,
  X,
  Sparkles,
  CheckSquare,
  Square,
  Loader2,
  Keyboard,
  BarChart3,
  ShieldAlert,
  ShieldCheck,
  Code2,
  Braces,
  ChevronDown,
} from 'lucide-react';
import { ResourceItem, FilterStatus, SourceFilter } from '../types';
import { bulkTranslateItems, withTranslationProvider } from '../utils/translation/translator';
import { BulkProviderModal, EXTERNAL_AI_PROVIDER_ID } from './BulkProviderModal';
import { ExternalAiModal } from './ExternalAiModal';
import { filterProjectItems } from '../utils/xml/xmlExporter';
import { analyzeProjectQa } from '../utils/qa/placeholderCheck';
import { scrollItemIntoView } from '../utils/editor/scrollToItem';
import { StringListRow } from './StringListRow';
import { QuickFilterButton, QuickFilterBar } from './QuickFilters';
import { applyQuickSnapshot, clearAllQuickFilters, toggleQuickFilter, useQuickFilters, QuickFilterId } from '../utils/qa/quickFilters';
import { useT } from '../i18n/i18n';
import { isLockedItem, translatableItems } from '../utils/items/translatable';

interface StringListProps {
  items: ResourceItem[];
  selectedId: string;
  onSelect: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  filterStatus: FilterStatus;
  onFilterChange: (status: FilterStatus) => void;
  sourceFilter?: SourceFilter;
  onSourceFilterChange?: (source: SourceFilter) => void;
  targetLang?: string;
  targetLocaleName?: string;
  appLang?: 'ar' | 'en';
  onBulkUpdateTranslations?: (updatedItems: ResourceItem[]) => void;
  onResetItemHistory?: (id: string) => void;
  /** The host (mobile drawer) provides its own search field in its header. */
  hideSearch?: boolean;
  /** Paints the list on the side-panel surface instead of the plain card white (drawer and sidebar). */
  panelSurface?: boolean;
  /** Keeps the search/filters block on plain white above that surface (the desktop sidebar's header row). */
  panelHeaderWhite?: boolean;
}

// Wrapped with React.memo below: re-renders only when its props change
// Where the list was left when it was last closed (kept while the app runs), so reopening continues from there
let lastListPosition: { top: number; limit: number; start: number } | null = null;
// Rows are rendered in a window around where the reader is (the rest is a spacer of about this height per row)
const ROW_ESTIMATE_PX = 104;

const StringListBase: React.FC<StringListProps> = ({
  items,
  selectedId,
  onSelect,
  searchQuery,
  onSearchChange,
  filterStatus,
  targetLang = 'ar',
  targetLocaleName,
  appLang = 'ar',
  onBulkUpdateTranslations,
  onResetItemHistory,
  hideSearch = false,
  panelSurface = false,
  panelHeaderWhite = false,
}) => {
  const { t, tb } = useT();
  const isAr = appLang === 'ar';
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [isBulkTranslating, setIsBulkTranslating] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ completed: number; total: number } | null>(null);
  const [qaFilter, setQaFilter] = useState<'all' | 'any_issue' | 'placeholder' | 'html'>('all');
  const [qaListExpanded, setQaListExpanded] = useState(false);
  // Merged summary card: collapsible to a short bar (remembered between openings)
  const [summaryCollapsed, setSummaryCollapsed] = useState(() => {
    try {
      return localStorage.getItem('stringsListSummaryCollapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleSummary = () =>
    setSummaryCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('stringsListSummaryCollapsed', next ? '1' : '0');
      } catch {
        /* storage unavailable: the choice just lasts for this session */
      }
      return next;
    });
  // Collapsing header. The header is the first thing inside the scrolling list and sticks to the top with a negative
  // offset, so while scrolling down it leaves with the first strings natively, in exact step with them (no JS per
  // frame). Scrolling back up mid-list slides it in again with a short animation.
  const listRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const collapseInnerRef = useRef<HTMLDivElement>(null);
  const hiddenOffsetRef = useRef(0);
  const headerShownRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const placeHeader = useCallback((shown: boolean, animate: boolean) => {
    const header = headerRef.current;
    if (!header) return;
    headerShownRef.current = shown;
    header.style.transition = animate ? 'top 240ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    header.style.top = shown ? '0px' : `${-hiddenOffsetRef.current}px`;
  }, []);
  useLayoutEffect(() => {
    const header = headerRef.current;
    const inner = collapseInnerRef.current;
    if (!header || !inner) return;
    const measure = () => {
      // what leaves the screen: the header's top padding plus the filters / summary block
      hiddenOffsetRef.current = inner.offsetTop + inner.offsetHeight;
      placeHeader(headerShownRef.current, false);
      // keep "scroll into view" from parking a string behind the part that stays
      const list = listRef.current;
      if (list) list.style.scrollPaddingTop = `${Math.max(0, header.offsetHeight - hiddenOffsetRef.current) + 8}px`;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [placeHeader]);

  const qaSummary = useMemo(() => analyzeProjectQa(items, targetLang), [items, targetLang]);

  // The status / source filters are the editor's quick filters (one shared state), so the three screens stay in sync
  const quickFilters = useQuickFilters();
  const quickActive = quickFilters.active;
  const aiOn = quickActive.includes('ai');
  const manualOn = quickActive.includes('manual');
  const sourceFilter: SourceFilter = aiOn ? 'ai' : manualOn ? 'manual' : 'all';
  const handleSetSourceFilter = (next: SourceFilter) => {
    if (next === 'all') {
      if (aiOn) toggleQuickFilter('ai', items);
      if (manualOn) toggleQuickFilter('manual', items);
    } else {
      toggleQuickFilter(next, items);
    }
  };

  // Counts (single-pass loop memoized for maximum performance with 1000+ keys). "All" counts every row in the
  // list, a locked one included, because it is right there to be seen. Every other count is work, and a locked
  // item is never work, so it counts in none of them.
  const counts = useMemo(() => {
    const countable = translatableItems(items);
    let untranslated = 0;
    let translated = 0;
    let needs_review = 0;
    let ai = 0;
    let manual = 0;

    for (const i of countable) {
      if (i.status === 'untranslated') untranslated++;
      else if (i.status === 'translated') translated++;
      else if (i.status === 'needs_review') needs_review++;

      if (i.status !== 'untranslated') {
        if (i.translationSource === 'ai') ai++;
        else manual++;
      }
    }
    return { all: items.length, untranslated, translated, needs_review, ai, manual };
  }, [items]);

  const totalTranslatedCount = counts.ai + counts.manual;
  const aiPercent = totalTranslatedCount > 0 ? Math.round((counts.ai / totalTranslatedCount) * 100) : 0;
  const manualPercent = totalTranslatedCount > 0 ? 100 - aiPercent : 0;

  // Filter items (memoized to prevent redundant array operations)
  const filteredItems = useMemo(() => {
    const base = applyQuickSnapshot(
      filterProjectItems(items, 'all', searchQuery, 'all'),
      quickFilters
    );
    if (qaFilter === 'all') return base;
    return base.filter((item) => {
      const itemQa = qaSummary.byItemId.get(item.id);
      if (!itemQa) return false;
      if (qaFilter === 'placeholder') return itemQa.hasPlaceholderIssue;
      if (qaFilter === 'html') return itemQa.hasHtmlIssue;
      return true;
    });
  }, [items, searchQuery, qaFilter, qaSummary, quickFilters]);

  // Incremental rendering limit (renders 25 items initially for ultra-fast instant mount, loads more on scroll)
  const [displayLimit, setDisplayLimit] = useState(() => lastListPosition?.limit ?? 25);
  const [windowStart, setWindowStart] = useState(() => lastListPosition?.start ?? 0);
  const displayLimitRef = useRef(displayLimit);
  const windowStartRef = useRef(windowStart);
  const topSpacerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    displayLimitRef.current = displayLimit;
    windowStartRef.current = windowStart;
  }, [displayLimit, windowStart]);
  // Reset when the filters change (adjusted during render, which avoids an extra render pass)
  const filterKey = `${searchQuery}|${filterStatus}|${sourceFilter}|${qaFilter}|${quickActive.join(',')}`;
  const [lastFilterKey, setLastFilterKey] = useState(filterKey);
  if (lastFilterKey !== filterKey) {
    setLastFilterKey(filterKey);
    setDisplayLimit(25);
    setWindowStart(0);
  }

  // Make sure the selected string is rendered: when it first appears or the selection moves (not while scrolling away
  // from it), render a window around it instead of every row in between
  const [syncedSelectedId, setSyncedSelectedId] = useState<string | null>(null);
  if (selectedId && syncedSelectedId !== selectedId) {
    setSyncedSelectedId(selectedId);
    const idx = filteredItems.findIndex((i) => i.id === selectedId);
    if (idx >= 0 && (idx >= displayLimit || idx < windowStart)) {
      setWindowStart(Math.max(0, idx - 15));
      setDisplayLimit(idx + 20);
    }
  }

  // Show the string being translated: centre it when the list opens, keep it visible as the selection moves.
  const firstScrollDone = useRef(lastListPosition !== null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const saved = lastListPosition;
    if (list && saved) {
      list.scrollTop = saved.top;
      lastScrollTopRef.current = saved.top;
    }
  }, []);
  const restoredRef = useRef(lastListPosition !== null);
  useEffect(() => {
    if (restoredRef.current) {
      restoredRef.current = false; // reopened where it was left: don't move it to the selection
      return;
    }
    if (!selectedId || !listRef.current) return;
    const first = !firstScrollDone.current;
    if (scrollItemIntoView(listRef.current, selectedId, first ? 'center' : 'nearest')) {
      firstScrollDone.current = true;
    }
  }, [selectedId]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const spacer = topSpacerRef.current;
    if (spacer && windowStartRef.current > 0) {
      const box = target.getBoundingClientRect();
      const sp = spacer.getBoundingClientRect();
      if (sp.bottom > box.top) {
        // The viewport is inside the blank estimate above the rendered rows (fast scroll up): render where it is
        const idx = Math.floor((box.top - sp.top) / ROW_ESTIMATE_PX);
        const start = Math.max(0, idx - 12);
        setWindowStart(start);
        setDisplayLimit(Math.max(start + 40, Math.min(displayLimitRef.current, start + 120)));
      } else if (sp.bottom > box.top - 400) {
        // Close to the first rendered row: load earlier ones before the reader gets there
        setWindowStart((prev) => Math.max(0, prev - 30));
      }
    }
    if (target.scrollTop + target.clientHeight >= target.scrollHeight - 250) {
      setDisplayLimit((prev) => (prev < filteredItems.length ? Math.min(filteredItems.length, prev + 30) : prev));
    }

    const top = Math.max(0, target.scrollTop);
    lastListPosition = { top, limit: displayLimitRef.current, start: windowStartRef.current };
    const delta = top - lastScrollTopRef.current;
    lastScrollTopRef.current = top;
    if (top <= 1) {
      // At the very top the header is simply in its natural place: go back to leaving with the list
      if (headerShownRef.current) placeHeader(false, false);
    } else if (delta < -6 && !headerShownRef.current && top > hiddenOffsetRef.current) {
      placeHeader(true, true); // scrolling up in the middle of the list: bring the header back
    } else if (delta > 6 && headerShownRef.current) {
      placeHeader(false, true); // scrolling down again: let it leave
    }
  }, [filteredItems.length, placeHeader]);

  // "Select all untranslated" must not offer an item that can never be translated.
  const filteredUntranslated = filteredItems.filter((i) => i.status === 'untranslated' && !isLockedItem(i));
  const allFilteredUntranslatedSelected =
    filteredUntranslated.length > 0 && filteredUntranslated.every((i) => checkedIds.has(i.id));

  const toggleItemChecked = useCallback((id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleToggleSelectUntranslated = () => {
    if (allFilteredUntranslatedSelected) {
      setCheckedIds((prev) => {
        const next = new Set(prev);
        filteredUntranslated.forEach((i) => next.delete(i.id));
        return next;
      });
    } else {
      setCheckedIds((prev) => {
        const next = new Set(prev);
        filteredUntranslated.forEach((i) => next.add(i.id));
        return next;
      });
    }
  };

  const [chooseProviderOpen, setChooseProviderOpen] = useState(false);
  const handleBulkTranslate = () => {
    if (checkedIds.size === 0 || isBulkTranslating || !onBulkUpdateTranslations) return;
    setChooseProviderOpen(true);
  };

  const [externalAiOpen, setExternalAiOpen] = useState(false);
  const runBulkTranslate = async (providerId: string) => {
    setChooseProviderOpen(false);
    if (providerId === EXTERNAL_AI_PROVIDER_ID) {
      setExternalAiOpen(true);
      return;
    }
    if (checkedIds.size === 0 || isBulkTranslating || !onBulkUpdateTranslations) return;
    const selectedItems = items.filter((i) => checkedIds.has(i.id));
    if (selectedItems.length === 0) return;

    setIsBulkTranslating(true);
    setBulkProgress({ completed: 0, total: selectedItems.length });

    try {
      const translatedItems = await withTranslationProvider(providerId, () =>
        bulkTranslateItems(selectedItems, targetLang, targetLocaleName, (completed, total) => {
          setBulkProgress({ completed, total });
        })
      );
      onBulkUpdateTranslations(translatedItems);
      setCheckedIds(new Set());
    } finally {
      setIsBulkTranslating(false);
      setBulkProgress(null);
    }
  };

  return (
    <div className={`relative flex flex-col h-full overflow-hidden ${panelSurface ? 'panel-surface' : 'bg-white'} dark:bg-[#131314] border-e border-slate-200/80 dark:border-slate-800/80 select-none`}>
      {externalAiOpen && (
        <ExternalAiModal
          items={items.filter((i) => checkedIds.has(i.id))}
          reviewPool={items}
          targetLang={targetLang ?? 'ar'}
          targetLocaleName={targetLocaleName}
          appLang={appLang}
          onClose={() => setExternalAiOpen(false)}
          onApply={(applied) => {
            onBulkUpdateTranslations?.(applied);
            setCheckedIds(new Set());
          }}
        />
      )}
      {chooseProviderOpen && (
        <BulkProviderModal
          count={checkedIds.size}
          appLang={appLang}
          onClose={() => setChooseProviderOpen(false)}
          onConfirm={runBulkTranslate}
        />
      )}
      {/* String Items List */}
      <div ref={listRef} onScroll={handleScroll} className="flex-1 overflow-y-auto" style={{ overflowAnchor: 'none' }}>
      {/* Search & Filter Header */}
      <div
        ref={headerRef}
        className={`sticky top-0 z-30 p-3.5 border-b border-slate-100 dark:border-slate-800/80 ${panelSurface && !panelHeaderWhite ? 'panel-surface' : 'bg-white'} dark:bg-[#131314]`}
      >
        <div ref={collapseInnerRef}>
        {!hideSearch && (
          <div className="mb-2.5">
        {/* M3 Search Bar */}
        <div className="relative flex items-center bg-slate-100 dark:bg-slate-800/80 rounded-full px-3.5 py-2 ring-1 ring-slate-200/60 dark:ring-slate-700/60 focus-within:ring-2 focus-within:ring-[#0B57D0] dark:focus-within:ring-[#A8C7FA] focus-within:bg-white dark:focus-within:bg-[#1E1F20] transition-all">
          <Search className="w-4 h-4 text-slate-600 dark:text-slate-400 shrink-0 me-2.5" />
          <input
            id="string-search-input"
            type="text"
            placeholder={t('search_key_or_text')}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full text-xs bg-transparent text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none"
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange('')}
              className="p-0.5 rounded-full text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              title={t('clear_search')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

          </div>
        )}

        {/* Chips + summary slide away while the list is scrolled down */}
        <div>
          <div>
            <div className="space-y-2.5 pb-2.5">
        {/* Quick filters (desktop; the mobile bar has its own button) */}
        <div className="hidden md:flex flex-col gap-1.5 text-xs">
          <div><QuickFilterButton appLang={appLang} /></div>
          <QuickFilterBar appLang={appLang} items={items} />
        </div>

        {/* M3 Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: t('all'), count: counts.all },
              { id: 'untranslated', label: t('untranslated'), count: counts.untranslated },
              { id: 'translated', label: t('done_2'), count: counts.translated },
              ...(counts.needs_review > 0 || quickActive.includes('review')
                ? [{ id: 'review', label: t('review'), count: counts.needs_review }]
                : []),
              // Not part of this list's own chips: shown only while it is switched on from the editor
              ...(quickActive.includes('new')
                ? [{ id: 'new', label: isAr ? 'جديد' : 'New', count: items.filter((i) => i.sourceChange).length }]
                : []),
              ...(quickActive.includes('ai')
                ? [{ id: 'ai', label: isAr ? 'ذكاء اصطناعي' : 'AI', count: counts.ai }]
                : []),
              ...(quickActive.includes('manual')
                ? [{ id: 'manual', label: isAr ? 'يدوي' : 'Manual', count: counts.manual }]
                : []),
              ...(quickActive.includes('plural')
                ? [{ id: 'plural', label: isAr ? 'صيغ الجمع' : 'Plurals', count: items.filter((i) => i.type === 'plural').length }]
                : []),
              ...(quickActive.includes('array')
                ? [{ id: 'array', label: isAr ? 'المصفوفات' : 'Arrays', count: items.filter((i) => i.type === 'array').length }]
                : []),
            ] as const
          ).map((chip) => {
            const isSelected = chip.id === 'all' ? quickActive.length === 0 : quickActive.includes(chip.id as QuickFilterId);
            return (
              <button
                key={chip.id}
                onClick={() => (chip.id === 'all' ? clearAllQuickFilters(items) : toggleQuickFilter(chip.id as QuickFilterId, items))}
                className={`inline-flex shrink-0 items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition cursor-pointer m3-state-layer ${
                  isSelected
                    ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#0842A0] dark:text-[#D3E3FD]'
                    : 'bg-[var(--panel-raised)] text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-[#2a3243]'
                }`}
              >
                <span>{chip.label}</span>
                <span className="text-[10px] opacity-90 tabular-nums">({chip.count})</span>
              </button>
            );
          })}
        </div>


        {/* Translation source summary + QA checks, merged into one collapsible card */}
        <div
          id="sidebar-translation-stats-summary"
          className="rounded-xl panel-raised border border-slate-200/80 dark:border-slate-800/90"
        >
          {/* The whole header row is one tap target, open or closed: the title, the badges and the chevron
              all live inside the same button, so tapping anywhere on the row toggles it. "Show all" stays a
              separate button beside it so it keeps its own action and no button is nested in another. */}
          <div className="flex items-center gap-1.5 px-2.5 py-2 text-[11px] select-none">
            <button
              type="button"
              onClick={toggleSummary}
              aria-expanded={!summaryCollapsed}
              title={summaryCollapsed ? t('show_content') : t('hide_content')}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-start font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <BarChart3 className="w-3.5 h-3.5 text-[#1EB996] shrink-0" />
                <span className="truncate">
                  {summaryCollapsed
                    ? t('content_hidden')
                    : t('translation_source_summary')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {summaryCollapsed && qaSummary.totalAffectedItemsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 whitespace-nowrap">
                    {isAr
                      ? `${qaSummary.totalAffectedItemsCount} تنبيه`
                      : `${qaSummary.totalAffectedItemsCount} issue${qaSummary.totalAffectedItemsCount > 1 ? 's' : ''}`}
                  </span>
                )}
                <span className="w-6 h-6 inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400">
                  <ChevronDown
                    className="w-4 h-4"
                    style={{
                      transform: summaryCollapsed ? 'rotate(0deg)' : 'rotate(180deg)',
                      transition: 'transform 380ms cubic-bezier(0.34, 1.4, 0.64, 1)',
                    }}
                  />
                </span>
              </span>
            </button>
            {sourceFilter !== 'all' && !summaryCollapsed && (
              <button
                type="button"
                onClick={() => handleSetSourceFilter('all')}
                className="text-[10px] font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer shrink-0"
              >
                {tb('show_all')}
              </button>
            )}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateRows: summaryCollapsed ? '0fr' : '1fr',
              opacity: summaryCollapsed ? 0 : 1,
              transition: 'grid-template-rows 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease',
            }}
          >
            <div className="overflow-hidden min-h-0">
              <div className="px-2.5 pb-2.5 space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {/* AI Translated Stat Pill */}
            <button
              type="button"
              onClick={() => handleSetSourceFilter('ai')}
              title={
                t('click_to_filter_strings_translated')
              }
              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-start transition cursor-pointer ${
                aiOn
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30'
                  : 'panel-inset border-slate-200/70 dark:border-slate-800 hover:border-amber-500/40 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              </div>
              <div className="flex items-baseline gap-1 shrink-0 tabular-nums">
                <span className="text-xs font-bold">{counts.ai}</span>
                <span className="text-[9px] text-slate-600 dark:text-slate-400">({aiPercent}%)</span>
              </div>
            </button>

            {/* Manual Input Stat Pill */}
            <button
              type="button"
              onClick={() => handleSetSourceFilter('manual')}
              title={
                t('click_to_filter_strings_translated_2')
              }
              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-start transition cursor-pointer ${
                manualOn
                  ? 'bg-[#1EB996]/15 border-[#1EB996]/50 text-emerald-900 dark:text-emerald-200 ring-1 ring-[#1EB996]/30'
                  : 'panel-inset border-slate-200/70 dark:border-slate-800 hover:border-[#1EB996]/40 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Keyboard className="w-3.5 h-3.5 text-[#1EB996] shrink-0" />
              </div>
              <div className="flex items-baseline gap-1 shrink-0 tabular-nums">
                <span className="text-xs font-bold">{counts.manual}</span>
                <span className="text-[9px] text-slate-600 dark:text-slate-400">({manualPercent}%)</span>
              </div>
            </button>
          </div>

              </div>

              <div className="mx-2.5 border-t border-slate-200/80 dark:border-slate-700/70" />

              <div id="sidebar-qa-checks-section" className="p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              {qaSummary.totalAffectedItemsCount > 0 ? (
                <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              )}
              <span data-i18n>{t('qa_checks')}</span>
            </div>

            <div className="flex items-center gap-1.5">
              {qaFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    setQaFilter('all');
                    setQaListExpanded(false);
                  }}
                  className="text-[10px] font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer"
                >
                  {tb('clear_filter')}
                </button>
              )}
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums ${
                  qaSummary.totalAffectedItemsCount > 0
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {qaSummary.totalAffectedItemsCount > 0
                  ? isAr
                    ? `${qaSummary.totalAffectedItemsCount} تنبيه`
                    : `${qaSummary.totalAffectedItemsCount} issue${qaSummary.totalAffectedItemsCount > 1 ? 's' : ''}`
                  : t('all_clear_2')}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {/* Placeholders (%s, %d) Check Card */}
            <button
              type="button"
              onClick={() => {
                if (qaFilter === 'placeholder') {
                  setQaFilter('all');
                  setQaListExpanded(false);
                } else {
                  setQaFilter('placeholder');
                  if (qaSummary.placeholderIssueItemsCount > 0) setQaListExpanded(true);
                }
              }}
              title={
                t('click_to_filter_strings_with')
              }
              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-start transition cursor-pointer ${
                qaFilter === 'placeholder'
                  ? 'bg-rose-500/15 border-rose-500/50 text-rose-800 dark:text-rose-200 ring-1 ring-rose-500/30'
                  : 'panel-inset border-slate-200/70 dark:border-slate-800 hover:border-rose-500/40 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Braces className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span data-i18n className="text-[11px] font-medium truncate">
                  {t('placeholders')}
                </span>
              </div>
              <span
                className={`text-xs font-bold tabular-nums shrink-0 ${
                  qaSummary.placeholderIssueItemsCount > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {qaSummary.placeholderIssueItemsCount}
              </span>
            </button>

            {/* HTML Tags Check Card */}
            <button
              type="button"
              onClick={() => {
                if (qaFilter === 'html') {
                  setQaFilter('all');
                  setQaListExpanded(false);
                } else {
                  setQaFilter('html');
                  if (qaSummary.htmlIssueItemsCount > 0) setQaListExpanded(true);
                }
              }}
              title={
                t('click_to_filter_strings_with_2')
              }
              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-start transition cursor-pointer ${
                qaFilter === 'html'
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30'
                  : 'panel-inset border-slate-200/70 dark:border-slate-800 hover:border-amber-500/40 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Code2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span data-i18n className="text-[11px] font-medium truncate">
                  {t('html_tags')}
                </span>
              </div>
              <span
                className={`text-xs font-bold tabular-nums shrink-0 ${
                  qaSummary.htmlIssueItemsCount > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {qaSummary.htmlIssueItemsCount}
              </span>
            </button>
          </div>

          {qaSummary.allIssues.length > 0 && (
            <div className="pt-1 border-t border-slate-200/60 dark:border-slate-800/80">
              <button
                type="button"
                onClick={() => setQaListExpanded((prev) => !prev)}
                className="w-full flex items-center justify-between gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 transition cursor-pointer"
              >
                <span data-i18n className="truncate">
                  {t('view_detected_issues', qaSummary.allIssues.length)}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                    qaListExpanded ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {qaListExpanded && (
                <div className="mt-1.5 space-y-1 max-h-36 overflow-y-auto pe-0.5">
                  {qaSummary.allIssues
                    .filter((iss) => {
                      if (qaFilter === 'placeholder') return iss.category === 'placeholder';
                      if (qaFilter === 'html') return iss.category === 'html';
                      return true;
                    })
                    .map((iss) => (
                      <button
                        key={iss.id}
                        type="button"
                        onClick={() => onSelect(iss.itemId)}
                        className="w-full text-start px-2 py-1.5 rounded-lg panel-inset border border-rose-200/70 dark:border-rose-900/40 hover:border-rose-400 transition cursor-pointer flex flex-col gap-0.5"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[10px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {iss.itemName}
                          </span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[9px] font-semibold shrink-0 ${
                              iss.category === 'placeholder'
                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            {iss.category === 'placeholder' ? '%s/%d' : 'HTML'}
                          </span>
                        </div>
                        <span className="text-[10px] text-rose-600 dark:text-rose-400 line-clamp-1">
                          {isAr ? iss.messageAr : iss.messageEn}
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
              </div>
            </div>
          </div>
        </div>
            </div>
          </div>
        </div>
        </div>

        {/* Bulk Selection & AI Translation Bar */}
        {onBulkUpdateTranslations && (
          <div className="flex items-center justify-between gap-1.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/70 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                id="stringlist-select-untranslated-btn"
                type="button"
                onClick={handleToggleSelectUntranslated}
                disabled={filteredUntranslated.length === 0 || isBulkTranslating}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--panel-raised)] border border-slate-200/80 dark:border-slate-800/90 hover:bg-slate-100 dark:hover:bg-[#2a3243] text-slate-700 dark:text-slate-200 font-medium transition cursor-pointer disabled:opacity-40 disabled:pointer-events-none truncate"
                title={t('select_all_untranslated_strings_in')}
              >
                {allFilteredUntranslatedSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#0B57D0] dark:text-[#A8C7FA] shrink-0" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span data-i18n className="truncate">
                  {t('select_untranslated', filteredUntranslated.length)}
                </span>
              </button>

              {checkedIds.size > 0 && !isBulkTranslating && (
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set())}
                  className="px-1.5 py-1 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition cursor-pointer shrink-0"
                  title={t('clear_selection')}
                >
                  {tb('clear')}
                </button>
              )}
            </div>

            {checkedIds.size > 0 && (
              <button
                id="stringlist-bulk-translate-btn"
                type="button"
                onClick={handleBulkTranslate}
                disabled={isBulkTranslating}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1EB996] hover:bg-[#19A585] text-white font-semibold shadow-2xs transition cursor-pointer disabled:opacity-60 shrink-0"
                title={t('bulk_translate_selected_strings')}
              >
                {isBulkTranslating ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>
                      {bulkProgress ? `${bulkProgress.completed}/${bulkProgress.total}` : t('translating')}
                    </span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3 h-3" />
                    <span data-i18n>{t('translate', checkedIds.size)}</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="p-2 space-y-1">
        {filteredItems.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
            <p data-i18n className="font-medium text-slate-700 dark:text-slate-300">
              {t('no_strings_match_filter')}
            </p>
            <p data-i18n className="text-[11px]">
              {t('try_clearing_search_or_changing')}
            </p>
          </div>
        ) : (
          <>
            {windowStart > 0 && <div ref={topSpacerRef} aria-hidden style={{ height: windowStart * ROW_ESTIMATE_PX }} />}
            {filteredItems.slice(windowStart, displayLimit).map((item) => (
              <StringListRow
                key={item.id}
                item={item}
                isSelected={item.id === selectedId}
                isChecked={checkedIds.has(item.id)}
                searchQuery={searchQuery}
                isAr={isAr}
                selectable={Boolean(onBulkUpdateTranslations)}
                qa={qaSummary.byItemId.get(item.id)}
                onSelect={onSelect}
                onToggleChecked={toggleItemChecked}
                onResetItemHistory={onResetItemHistory}
              />
            ))}

          {displayLimit < filteredItems.length && (
            <div className="py-2.5 text-center">
              <button
                type="button"
                onClick={() => setDisplayLimit((prev) => Math.min(filteredItems.length, prev + 100))}
                className="text-xs text-[#0B57D0] dark:text-[#A8C7FA] hover:underline px-3 py-1 font-medium cursor-pointer"
              >
                {tb('show_more_of', displayLimit, filteredItems.length)}
              </button>
            </div>
          )}
        </>
      )}
      </div>
      </div>
    </div>
  );
};

export const StringList = React.memo(StringListBase);
