import { debugIgnored } from '../utils/debug';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, lazy } from 'react';
import { Archive, Upload, Download, Sparkles, Languages, Layers, LayoutList, Globe, FileDiff, Keyboard, ChevronDown, X, Palette, Contrast, Paintbrush, FolderOpen, TextCursorInput, SpellCheck } from 'lucide-react';
import { TranslationProject } from '../types';

import { getArabicLanguageName } from '../utils/language/languages';
import { getStoredItem, setStoredItem } from '../utils/storage/storage';
import { applyAppTheme, getInitialAppTheme, AppTheme } from '../utils/ui/theme';
import { translationPercent } from '../utils/ui/translationPercent';
import { translatableItems } from '../utils/items/translatable';
import { getProviderDisplayName } from './providers/providerDisplayName';
import { APP_LANGUAGES, THEME_OPTIONS } from './headerOptions';
import { Deferred, withRetry } from './Deferred';

import { PWAInstallButton } from './PWAInstallButton';
import { DemoBanner } from './DemoBanner';
import { QuickFilterButton } from './QuickFilters';
import { Menu as MenuIcon } from 'lucide-react';
import { SidebarIcon } from './SidebarIcon';
import { getAllTranslationProviders, getActiveProviderId } from '../utils/translation/translator';
import { useT, useCustomLanguages } from '../i18n/i18n';
import { FontIcon } from './FontIcon';
import { ACCENT_VARIANTS, applyAccentVariant, getDefaultVariantIndex, AccentColorId } from '../utils/editor/accentVariants';

// Opened from the side menu, not drawn with the header: the provider settings panel (the largest piece of the
// settings screen), the quality and progress sections, the font menu and the add-language dialog load when they
// are first opened instead of with the app. Each one has its own boundary, so the header around it stays put.
const ProvidersPanel = lazy(withRetry(() => import('./ProvidersPanel').then((m) => ({ default: m.ProvidersPanel }))));
const TranslationStatsSection = lazy(withRetry(() => import('./TranslationStatsSection').then((m) => ({ default: m.TranslationStatsSection }))));
const QaSection = lazy(withRetry(() => import('./QaSection').then((m) => ({ default: m.QaSection }))));
const FontPanel = lazy(withRetry(() => import('./FontPanel')));
const AddLanguageModal = lazy(withRetry(() => import('./AddLanguageModal')));

const ACCENT_COLORS = [
  { id: 'teal', label: 'Teal', labelAr: 'زمردي', swatchClass: 'bg-emerald-500' },
  { id: 'blue', label: 'Blue', labelAr: 'أزرق', swatchClass: 'bg-blue-500' },
  { id: 'violet', label: 'Violet', labelAr: 'بنفسجي', swatchClass: 'bg-violet-500' },
  { id: 'rose', label: 'Rose', labelAr: 'وردي', swatchClass: 'bg-rose-500' },
  { id: 'amber', label: 'Amber', labelAr: 'كهرماني', swatchClass: 'bg-amber-500' },
  { id: 'cyan', label: 'Cyan', labelAr: 'سماوي', swatchClass: 'bg-cyan-500' },
] as const satisfies readonly { id: AccentColorId; label: string; labelAr: string; swatchClass: string }[];

// The pickers show their options in reverse order (the user asked for that order in both interfaces), computed
// once here so the render does not copy the arrays on every pass.
const ACCENT_COLORS_REVERSED = [...ACCENT_COLORS].reverse();
const THEME_OPTIONS_REVERSED = [...THEME_OPTIONS].reverse();

const ACCENT_VARIANTS_STORAGE_KEY = 'app_accent_variants';
/** Vertical drag distance (px) needed to cycle one step through a swatch's shade variants. */
const ACCENT_DRAG_STEP_PX = 20;

/** Which shade variant (index into ACCENT_VARIANTS[id]) is currently assigned to each swatch slot. */
function loadAccentVariantIndexes(): Record<AccentColorId, number> {
  const base = Object.fromEntries(
    ACCENT_COLORS.map((c) => [c.id, getDefaultVariantIndex(c.id)])
  ) as Record<AccentColorId, number>;
  try {
    const raw = getStoredItem(ACCENT_VARIANTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<AccentColorId, number>>;
      for (const id of ACCENT_COLORS.map((c) => c.id)) {
        const n = parsed[id];
        if (typeof n === 'number' && n >= 0 && n < ACCENT_VARIANTS[id].length) base[id] = n;
      }
    }
  } catch (err) {
    debugIgnored('accentVariants', err);
  }
  return base;
}

interface HeaderProps {
  project: TranslationProject;
  activeView: 'editor' | 'table';
  onViewChange: (view: 'editor' | 'table') => void;
  onOpenImport: () => void;
  onOpenExport: () => void;
  onLoadSample: () => void;
  onLanguageChange: (locale: string) => void;
  onOpenLanguageModal?: () => void;
  appLang?: 'ar' | 'en';
  onAppLangChange?: (lang: string) => void;
  uiLang?: string;
  appTheme?: AppTheme;
  onAppThemeChange?: (theme: AppTheme) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  undoCount?: number;
  redoCount?: number;
  autoTranslate?: boolean;
  onToggleAutoTranslate?: (enabled: boolean) => void;
  predictiveWords?: boolean;
  onTogglePredictiveWords?: (enabled: boolean) => void;
  autoCorrect?: boolean;
  onToggleAutoCorrect?: (enabled: boolean) => void;
  /** Narrow container (landscape split half): the top bar wraps instead of overflowing. */
  compact?: boolean;
  /** Landscape split: 'bar' = top app bar + drawer only, 'stats' = progress and counts only, 'all' = both. */
  part?: 'all' | 'bar' | 'stats' | 'legend' | 'track' | 'dock' | 'barTrack' | 'tableLegend';
  /** Dock only: opens the strings list and how many strings it holds. */
  onOpenStringsList?: () => void;
  stringsCount?: number;
  onResetItemHistory?: (id: string) => void;
  onSelectString?: (id: string) => void;
  onOpenFilesModal?: () => void;
  onOpenShortcuts?: () => void;
  onOpenUpdateSource?: () => void;
  onOpenMultiLang?: () => void;
  savedFilesCount?: number;
  currentFileName?: string;
}

// Wrapped with React.memo below: re-renders only when its props change
const HeaderBase: React.FC<HeaderProps> = ({
  project,
  activeView,
  onViewChange,
  onOpenImport,
  onOpenExport,
  onLoadSample,
  onOpenLanguageModal,
  appLang = 'ar',
  onAppLangChange,
  uiLang,
  appTheme: propAppTheme,
  onAppThemeChange,
  autoTranslate = false,
  onToggleAutoTranslate,
  predictiveWords = false,
  onTogglePredictiveWords,
  autoCorrect = true,
  onToggleAutoCorrect,
  compact = false,
  part = 'all',
  onOpenStringsList,
  stringsCount = 0,
  onResetItemHistory,
  onSelectString,
  onOpenFilesModal,
  onOpenShortcuts,
  onOpenUpdateSource,
  onOpenMultiLang,
  savedFilesCount = 0,
  currentFileName,
}) => {
  const { t } = useT();
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  // Which physical edge the drawer slides from when it was opened by an edge swipe (null = the default side)
  const [edgeSide, setEdgeSide] = useState<'left' | 'right' | null>(null);
  // The side follows the chosen language (not the document direction, which is applied a moment later):
  // LTR languages open the menu from the left, RTL ones from the right (the top bar is mirrored to match).
  const wantedSide: 'left' | 'right' = edgeSide ?? (appLang === 'ar' ? 'right' : 'left');
  // Side the open menu is actually drawn on. When the language changes while the menu is open it first slides out
  // on the old side, then is rebuilt on the new one (see the effect below), keeping all of its state.
  const [shownSide, setShownSide] = useState<'left' | 'right'>(wantedSide);
  const [prevDrawerOpen, setPrevDrawerOpen] = useState(rightDrawerOpen);
  if (prevDrawerOpen !== rightDrawerOpen) {
    setPrevDrawerOpen(rightDrawerOpen);
    if (rightDrawerOpen) setShownSide(wantedSide); // opening: always start on the right side
  }
  if (!rightDrawerOpen && shownSide !== wantedSide) setShownSide(wantedSide);
  const sideSwitching = rightDrawerOpen && shownSide !== wantedSide;
  const drawerSide = shownSide;
  // Changing the language drops an edge-swipe override so the menu goes to the language's own side
  const [prevAppLang, setPrevAppLang] = useState(appLang);
  if (prevAppLang !== appLang) {
    setPrevAppLang(appLang);
    setEdgeSide(null);
  }
  const drawerScrollElRef = useRef<HTMLDivElement>(null);
  const drawerScrollTopRef = useRef(0);
  useEffect(() => {
    if (!sideSwitching) return;
    const t = window.setTimeout(() => setShownSide(wantedSide), 210);
    return () => window.clearTimeout(t);
  }, [sideSwitching, wantedSide]);
  useEffect(() => {
    if (!rightDrawerOpen) drawerScrollTopRef.current = 0;
  }, [rightDrawerOpen]);
  // The rebuilt menu returns to where the person was scrolled
  useLayoutEffect(() => {
    const el = drawerScrollElRef.current;
    if (el && drawerScrollTopRef.current > 0) el.scrollTop = drawerScrollTopRef.current;
  }, [shownSide]);
  const drawerOwner = part === 'all' || part === 'bar' || part === 'dock' || part === 'barTrack';

  // Swipe in from either screen edge to open the drawer from that side
  useEffect(() => {
    if (!drawerOwner || rightDrawerOpen) return;
    const EDGE = 48;
    let start: { x: number; y: number; side: 'left' | 'right' } | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const w = window.innerWidth;
      if (t.clientX <= EDGE) start = { x: t.clientX, y: t.clientY, side: 'left' };
      else if (t.clientX >= w - EDGE) start = { x: t.clientX, y: t.clientY, side: 'right' };
      else start = null;
      if (!start) return;
      // One rule for every drag: it belongs to whatever it started on. A touch that begins on a control,
      // or on a surface that owns its own drag (marked data-gesture-owner), keeps the gesture, so swiping
      // the delete button or a language row can never open this panel by accident.
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest('button,a,input,textarea,select,[role="button"],[contenteditable="true"],[data-gesture-owner]')) {
        start = null;
        return;
      }
      // While a panel is already open, a drag from the opposite edge must not open the other one behind it.
      if (document.querySelector('[data-open-panel]')) {
        start = null;
        return;
      }
      // A touch that begins on something that scrolls sideways (e.g. the symbol bar on a narrow phone) belongs to it
      for (let n = e.target instanceof Element ? e.target : null; n && n !== document.body; n = n.parentElement) {
        const ox = getComputedStyle(n).overflowX;
        if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 1) {
          start = null;
          return;
        }
      }
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) return;
      const dx = (e.touches[0].clientX - start.x) * (start.side === 'left' ? 1 : -1);
      const dy = Math.abs(e.touches[0].clientY - start.y);
      if (dx > 50 && dx > dy * 1.5) {
        const side = start.side;
        start = null;
        // Open whichever panel's button sits closer to the edge the swipe came from
        const centerX = (sel: string): number | null => {
          const r = document.querySelector(sel)?.getBoundingClientRect();
          return r && r.width > 0 ? r.left + r.width / 2 : null;
        };
        const edgeX = side === 'left' ? 0 : window.innerWidth;
        const listX = onOpenStringsList ? centerX('#mobile-drawer-btn, #dock-strings-list-btn') : null;
        const sideX = centerX('#header-right-drawer-btn');
        if (listX !== null && (sideX === null || Math.abs(listX - edgeX) < Math.abs(sideX - edgeX))) {
          onOpenStringsList?.();
        } else {
          setEdgeSide(side);
          setRightDrawerOpen(true);
        }
      }
    };
    const onEnd = () => {
      start = null;
    };
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
  }, [drawerOwner, rightDrawerOpen, onOpenStringsList]);
  const [appLangMenuOpen, setAppLangMenuOpen] = useState(false);
  const [addLangOpen, setAddLangOpen] = useState(false);
  const customLangs = useCustomLanguages();
  const langDrag = useRef<{ x: number; left: number } | null>(null);
  const [drawerSwipeX, setDrawerSwipeX] = useState(0);
  const [isSwipingDrawer, setIsSwipingDrawer] = useState(false);
  const drawerTouchStartRef = useRef<{ x: number; y: number; t: number } | null>(null);
  // Furthest point the finger reached during the current touch, so the close decision can be made from the
  // whole gesture rather than from wherever the finger happened to lift.
  const drawerTouchTravelRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const isAr = appLang === 'ar';
  const addLangButton = (
    <button
      type="button"
      onClick={() => setAddLangOpen(true)}
      title={t('add_lang_tooltip')}
      aria-label="Add a language"
      className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-lg leading-none text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white bg-slate-200/70 dark:bg-[#252F42] cursor-pointer"
    >
      +
    </button>
  );

  const [accentColor, setAccentColor] = useState<AccentColorId>(() => {
    const saved = getStoredItem('app_accent_color') as AccentColorId | null;
    if (saved && ACCENT_COLORS.some((c) => c.id === saved)) {
      return saved;
    }
    return 'teal';
  });

  // Per-swatch assigned shade variant (independent of which slot is the active accent)
  const [accentVariantIndexes, setAccentVariantIndexes] = useState<Record<AccentColorId, number>>(loadAccentVariantIndexes);
  // Which swatch's shade-picker column is currently open (only one at a time)
  const [openVariantSlot, setOpenVariantSlot] = useState<AccentColorId | null>(null);
  // Tracks an in-progress drag-to-cycle gesture on a swatch: at most one shade change per gesture
  // (`cycled`), and whether the most recent pointer-up was a drag (so the click that follows it can
  // be suppressed instead of toggling the dropdown / reselecting).
  const accentDragRef = useRef<{ id: AccentColorId; startY: number; dragged: boolean; cycled: boolean } | null>(null);
  const lastAccentDragEndRef = useRef<{ id: AccentColorId; time: number } | null>(null);
  // Wraps all 6 swatches (and any open shade column); a tap outside this row closes the open column.
  const paletteRowRef = useRef<HTMLDivElement>(null);
  // Live mirror of openVariantSlot for the always-on outside-tap listener below (avoids resubscribing).
  const openVariantSlotRef = useRef<AccentColorId | null>(null);
  useEffect(() => {
    openVariantSlotRef.current = openVariantSlot;
  }, [openVariantSlot]);

  // The panel owns the provider forms; the header only needs to know which provider is active
  const [providersRevision, setProvidersRevision] = useState(0);
  const activeProviderObj = useMemo(() => {
    void providersRevision;
    const list = getAllTranslationProviders();
    return list.find((p) => p.id === getActiveProviderId()) || list[0];
  }, [providersRevision]);

  const [themeSubmenuOpen, setThemeSubmenuOpen] = useState(false);
  const [paletteSubmenuOpen, setPaletteSubmenuOpen] = useState(false);
  const [fontSubmenuOpen, setFontSubmenuOpen] = useState(false);

  // The colour row and its open column are a drag surface of their own: a finger on them picks a shade and
  // must never move the drawer or the page behind it. The guard steps aside when the column itself has
  // somewhere to scroll, so the column keeps its own scrolling instead of losing the gesture wholesale.
  useEffect(() => {
    const el = paletteRowRef.current;
    if (!el) return;
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const column = el.querySelector<HTMLElement>('[data-accent-variant-menu]');
      if (column && column.scrollHeight > column.clientHeight + 1) return;
      e.preventDefault();
    };
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => el.removeEventListener('touchmove', onMove);
  }, [paletteSubmenuOpen, openVariantSlot]);


  const [localAppTheme, setLocalAppTheme] = useState<AppTheme>(() => getInitialAppTheme());

  const appTheme = propAppTheme ?? localAppTheme;

  const handleSelectTheme = (newTheme: AppTheme) => {
    applyAppTheme(newTheme);
    setLocalAppTheme(newTheme);
    if (onAppThemeChange) {
      onAppThemeChange(newTheme);
    }
  };

  useEffect(() => {
    applyAppTheme(appTheme);
  }, [appTheme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-accent', accentColor);
    setStoredItem('app_accent_color', accentColor);
  }, [accentColor]);

  // Re-applies the active slot's assigned shade whenever the active accent or that slot's assigned
  // variant changes.
  useEffect(() => {
    const index = accentVariantIndexes[accentColor] ?? getDefaultVariantIndex(accentColor);
    applyAccentVariant(ACCENT_VARIANTS[accentColor][index]);
  }, [accentColor, accentVariantIndexes]);

  // Picking a shade from an open column keeps the column open so more shades can be tried; picking
  // the shade that's already selected (tapping it again) closes the column instead, with no change.
  const selectAccentVariant = (id: AccentColorId, index: number) => {
    const alreadySelected = accentVariantIndexes[id] === index;
    if (alreadySelected) {
      setOpenVariantSlot(null);
      return;
    }
    setAccentVariantIndexes((prev) => {
      const next = { ...prev, [id]: index };
      try {
        setStoredItem(ACCENT_VARIANTS_STORAGE_KEY, JSON.stringify(next));
      } catch (err) {
        debugIgnored('accentVariants', err);
      }
      return next;
    });
  };

  const cycleAccentVariant = (id: AccentColorId, direction: 1 | -1) => {
    const variants = ACCENT_VARIANTS[id];
    setAccentVariantIndexes((prev) => {
      const current = prev[id] ?? 0;
      const next = (current + direction + variants.length) % variants.length;
      const updated = { ...prev, [id]: next };
      try {
        setStoredItem(ACCENT_VARIANTS_STORAGE_KEY, JSON.stringify(updated));
      } catch (err) {
        debugIgnored('accentVariants', err);
      }
      return updated;
    });
  };

  // Closes the open shade column on a tap anywhere outside the swatch row (the open column itself
  // counts as inside; selectAccentVariant decides when picking a shade closes it). The click that
  // follows the closing tap is swallowed so it doesn't also activate whatever is underneath it.
  useEffect(() => {
    const suppressNextClickRef = { current: false };
    const handlePointerDown = (e: PointerEvent) => {
      if (!openVariantSlotRef.current) return;
      if (paletteRowRef.current && e.target instanceof Node && !paletteRowRef.current.contains(e.target)) {
        setOpenVariantSlot(null);
        suppressNextClickRef.current = true;
      }
    };
    const handleClickCapture = (e: MouseEvent) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('click', handleClickCapture, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('click', handleClickCapture, true);
    };
  }, []);

  const handleRandomAccentColor = () => {
    const remaining = ACCENT_COLORS.filter((c) => c.id !== accentColor);
    const randomPick = remaining[Math.floor(Math.random() * remaining.length)] || ACCENT_COLORS[0];
    setAccentColor(randomPick.id);
    if (window.navigator?.vibrate) {
      try {
        window.navigator.vibrate(12);
      } catch (err) {
        debugIgnored('haptics', err);
      }
    }
  };

  // Compute translation statistics. A translatable="false" item can never be translated, so it counts for
  // neither the finished side nor the total.
  const countableItems = translatableItems(project.items);
  const totalItems = countableItems.length;
  let translatedCount = 0;
  let needsReviewCount = 0;

  for (const item of countableItems) {
    if (item.status === 'translated') {
      translatedCount++;
    } else if (item.status === 'needs_review') {
      needsReviewCount++;
    }
  }

  const translatedPercent = translationPercent(translatedCount, totalItems);
  const reviewPercent = totalItems > 0 ? Math.round((needsReviewCount / totalItems) * 100) : 0;
  const untranslatedPercent = totalItems > 0 ? Math.max(0, 100 - translatedPercent - reviewPercent) : 0;
  // The orange band uses a vivid orange so the color change is unmistakable;
  // the previous orange-700 read as red. The yellow band uses amber-500
  // (user-picked from a six-shade comparison): yellow-700 read as brown
  // and yellow-600 still read as mustard.
  // Each step keeps its own hue and carries a white label at 4.8:1 or better; orange-500 and amber-500 read
  // as the right colours but only reached 2.8 and 2.2 against white, so both moved one step darker.
  const translatedPillColorClass =
    translatedPercent <= 30
      ? 'bg-red-600'
      : translatedPercent <= 60
        ? 'bg-orange-700'
        : translatedPercent <= 80
          ? 'bg-amber-700'
          : 'bg-green-700';
  const exactTranslatedWidth = totalItems > 0 ? (translatedCount / totalItems) * 100 : 0;
  const exactReviewWidth = totalItems > 0 ? (needsReviewCount / totalItems) * 100 : 0;

  const showBar = part === 'all' || part === 'bar' || part === 'barTrack';
  const showTrack = part === 'all' || part === 'stats' || part === 'track' || part === 'barTrack';
  const showLegend = part === 'all' || part === 'stats' || part === 'legend' || part === 'tableLegend';
  const showStatsBlock = showTrack || showLegend;

  return (
    <>
      <header className={`${part !== 'all' ? '' : 'sticky top-0 z-30'} bg-white/95 dark:bg-[#131314]/95 backdrop-blur-md md:border-b border-slate-200/80 dark:border-slate-800/80 transition-colors`}>
        {part === 'dock' && (
          <div className="px-2 py-1.5 flex flex-row-reverse items-center justify-between gap-1.5 text-xs">
            <div className="flex flex-row-reverse items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={onOpenFilesModal}
              className="flex items-center gap-2 h-9 px-2.5 rounded-xl bg-slate-100 dark:bg-[#1E2430] text-slate-800 dark:text-slate-100 shrink-0 min-w-0 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 text-[#0B57D0] dark:text-[#1EB996] shrink-0" />
              <span data-i18n className="font-semibold">{t('files')}</span>
              {currentFileName && (
                <span className="max-w-[90px] truncate font-mono text-slate-600 dark:text-slate-400" dir="ltr">({currentFileName})</span>
              )}
              {savedFilesCount > 0 && <span className="font-bold tabular-nums">{savedFilesCount}</span>}
            </button>
            <QuickFilterButton appLang={appLang} className="h-9 shrink-0 text-xs" />
            <button
              id="dock-strings-list-btn"
              type="button"
              onClick={onOpenStringsList}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-transparent font-medium text-slate-800 dark:text-slate-200 shrink-0 cursor-pointer"
            >
              <MenuIcon className="w-4 h-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span data-i18n>{t('strings_list', stringsCount)}</span>
            </button>
            </div>
            <div className="flex flex-row-reverse items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onViewChange('table')}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60 text-slate-800 dark:text-slate-200 font-medium shrink-0 cursor-pointer"
            >
              <LayoutList className="w-3.5 h-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span data-i18n>{t('table')}</span>
            </button>
            <button
              id="header-right-drawer-btn"
              type="button"
              onClick={() => {
                setAppLangMenuOpen(false);
                setEdgeSide(null);
                setRightDrawerOpen(true);
              }}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60 shrink-0 cursor-pointer"
              title={t('open_sidebar_menu')}
              aria-label="Open Actions Menu"
            >
              <SidebarIcon className="w-4.5 h-4.5 text-slate-700 dark:text-slate-200" />
            </button>
            </div>
          </div>
        )}

        {showBar && (
          <>
        {/* Material 3 Top App Bar */}
        <div className={`max-w-7xl mx-auto px-4 sm:px-6 ${compact ? 'min-h-13 py-1.5 flex-wrap gap-y-1.5' : 'h-13 sm:h-14'} flex flex-row-reverse items-center justify-between gap-4`}>
          {/* Files Button (replacing App Icon & Name at top left corner) */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              id="header-files-menu-btn"
              type="button"
              onClick={onOpenFilesModal}
              className="flex items-center gap-2 px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-[#1E2430] dark:hover:bg-[#283244] text-slate-800 dark:text-slate-100 transition cursor-pointer shadow-xs group"
              title={t('view_manage_imported_xml_files')}
            >
              <div className="w-6 h-6 rounded-lg bg-[#0B57D0]/10 dark:bg-[#1EB996]/15 flex items-center justify-center text-[#0B57D0] dark:text-[#1EB996] group-hover:scale-105 transition-transform shrink-0">
                <FolderOpen className="w-3.5 h-3.5" />
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span data-i18n className="font-semibold text-xs sm:text-sm text-slate-900 dark:text-white">
                  {t('files')}
                </span>
                {currentFileName && (
                  <span className="hidden sm:inline-block max-w-[110px] md:max-w-[150px] truncate text-xs text-slate-600 dark:text-slate-400 font-mono">
                    ({currentFileName})
                  </span>
                )}
              </div>
              {savedFilesCount > 0 && (
                <span className="text-[11px] font-bold text-slate-900 dark:text-white tabular-nums px-0.5">
                  {savedFilesCount}
                </span>
              )}
            </button>
          </div>

          {/* Center / Navigation Controls */}
          <div className="hidden md:flex items-center gap-3">
            {/* M3 Segmented Button for View Switching */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800/90 rounded-full p-1 border border-slate-200/60 dark:border-slate-700/60">
              <button
                id="view-editor-btn"
                onClick={() => onViewChange('editor')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                  activeView === 'editor'
                    ? 'bg-white dark:bg-[#282B30] text-[#0B57D0] dark:text-[#A8C7FA] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span data-i18n>{t('editor')}</span>
              </button>
              <button
                id="view-table-btn"
                onClick={() => onViewChange('table')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                  activeView === 'table'
                    ? 'bg-white dark:bg-[#282B30] text-[#0B57D0] dark:text-[#A8C7FA] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span data-i18n>{t('all_strings_3')}</span>
              </button>
            </div>

            {/* M3 Target Language Selector Pill */}
            <div className="relative inline-flex items-center">
              <button
                id="header-open-lang-modal-btn"
                onClick={onOpenLanguageModal}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800/90 border border-slate-200/60 dark:border-slate-700/60 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition cursor-pointer shadow-xs group"
                title={t('switch_target_language')}
              >
                <Globe className="w-3.5 h-3.5 text-[#0B57D0] dark:text-[#A8C7FA] group-hover:rotate-12 transition-transform" />
                <span className="font-semibold">
                  {isAr
                    ? getArabicLanguageName(project.targetLang, project.targetLocaleName)
                    : project.targetLocaleName || project.targetLang}
                </span>
                <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400 bg-black/10 dark:bg-black/30 px-1.5 py-0.5 rounded">
                  values-{project.targetLang}
                </span>
                <ChevronDown className="w-3 h-3 text-slate-400 group-hover:text-slate-200" />
              </button>
            </div>
          </div>

          {/* Right Actions - Far Right List Icon Button */}
          <div className="flex flex-row-reverse items-center gap-2 shrink-0">
            <button
              id="header-load-sample-btn"
              onClick={onLoadSample}
              className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition cursor-pointer m3-state-layer"
              title={t('load_sample_android_strings_xml')}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span data-i18n>{t('sample')}</span>
            </button>

            {/* Table / Editor View Switch Button next to the top-right Sidebar Button */}
            <button
              id="header-mobile-view-toggle-btn"
              type="button"
              onClick={() => onViewChange(activeView === 'editor' ? 'table' : 'editor')}
              className="md:hidden inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200/60 dark:border-slate-700/60 text-xs font-medium transition cursor-pointer m3-state-layer"
              title={
                activeView === 'editor'
                  ? t('switch_to_table_view')
                  : t('switch_to_editor_view')
              }
            >
              {activeView === 'editor' ? (
                <>
                  <LayoutList className="w-3.5 h-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span data-i18n>{t('table')}</span>
                </>
              ) : (
                <>
                  <Layers className="w-3.5 h-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span data-i18n>{t('editor')}</span>
                </>
              )}
            </button>

            {/* Far Right Sidebar Icon Button to Open Right Drawer */}
            <button
              id="header-right-drawer-btn"
              type="button"
              onClick={() => {
                setAppLangMenuOpen(false);
                setEdgeSide(null);
                setRightDrawerOpen(true);
              }}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200/60 dark:border-slate-700/60 transition cursor-pointer m3-state-layer"
              title={t('open_sidebar_menu')}
              aria-label="Open Actions Menu"
            >
              <SidebarIcon className="w-4.5 h-4.5 text-slate-700 dark:text-slate-200" />
            </button>
          </div>
        </div>

          </>
        )}

        {showStatsBlock && (
          <>
        {/* Visual Progress Bar & Translated vs. Untranslated Breakdown */}
        <div className="bg-white/95 dark:bg-[#131314]/95 border-t border-slate-200/60 dark:border-slate-800/70">
          {/* Segmented Progress Track - thin (h-1), edge-to-edge, touching spacer line above */}
          {showTrack && (
          <div
            role="progressbar"
            aria-valuenow={translatedPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Translation progress: ${translatedPercent}% translated, ${untranslatedPercent}% untranslated`}
            className="w-full h-1 bg-slate-200/90 dark:bg-slate-800 overflow-hidden block"
          >
            <svg
              viewBox="0 0 100 4"
              preserveAspectRatio="none"
              className="w-full h-full block"
            >
              {/* Untranslated background track */}
              <rect
                x={0}
                y={0}
                width={100}
                height={4}
                className="fill-slate-200 dark:fill-slate-800"
              />
              {/* Translated segment */}
              <rect
                x={0}
                y={0}
                width={exactTranslatedWidth}
                height={4}
                className="fill-[#1EB996] transition-all duration-300 ease-out"
              />
              {/* Needs Review segment */}
              {exactReviewWidth > 0 && (
                <rect
                  x={exactTranslatedWidth}
                  y={0}
                  width={exactReviewWidth}
                  height={4}
                  className="fill-amber-400 transition-all duration-300 ease-out"
                />
              )}
            </svg>
          </div>
          )}

          {showLegend && (
          <div className={part === 'legend' ? 'px-3 py-1.5' : 'max-w-7xl mx-auto px-4 sm:px-6 pt-3 pb-0 md:py-2 bg-[var(--app-bg)]'}>
            {/* Breakdown Legend & Mobile View Switcher */}
            <div className={`flex items-center justify-between gap-2 text-slate-600 dark:text-slate-400 ${part === 'legend' ? 'text-[10px] flex-nowrap' : 'text-[11px] sm:text-xs flex-wrap'}`}>
              <div className={`flex items-center ${part === 'legend' ? 'gap-2 flex-nowrap whitespace-nowrap' : 'gap-3 flex-wrap'}`}>
                {/* Translated stat pill */}
                <div className="inline-flex items-center gap-1.5">
                  <div className="inline-flex items-center rounded-md overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.25)]">
                    <span
                      data-a11y-exempt="translated-pill"
                      className={`px-2 py-0.5 text-[11px] sm:text-xs font-bold text-white tabular-nums transition-colors duration-300 ${translatedPillColorClass}`}
                    >
                      {translatedPercent}%
                    </span>
                    <span className="px-2.5 py-0.5 text-[11px] sm:text-xs font-semibold bg-slate-800 dark:bg-slate-700 text-white">
                      {t('translated')}
                    </span>
                  </div>
                  <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                    ({translatedCount}/{totalItems})
                  </span>
                </div>

                {/* Needs review stat (if any) */}
                {needsReviewCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <div className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                      <span className="text-amber-700 dark:text-amber-300 font-medium tabular-nums">
                        {reviewPercent}% {t('review')} ({needsReviewCount})
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
          )}
        </div>
          </>
        )}
      </header>

      {/* Right-Side Slide-Out Drawer for Import & Export */}
      {(showBar || part === 'dock') && rightDrawerOpen && (
        <div className="fixed inset-0 z-50 flex" style={{ direction: 'ltr', justifyContent: drawerSide === 'left' ? 'flex-start' : 'flex-end' }}>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
            onClick={() => {
              setAppLangMenuOpen(false);
              setRightDrawerOpen(false);
            }}
          />

          {/* Drawer Content on the Right Side */}
          <aside
            key={shownSide}
            data-open-panel
            onTouchStart={(e) => {
              if (e.touches.length === 1) {
                // A drag belongs to whatever it started on. Only surfaces that own their own drag (the
                // colour column, the language strip, a slider, a field) keep it; an ordinary button row
                // does not, so a swipe across the panel's content still closes it.
                if ((e.target as Element | null)?.closest('input,textarea,select,[contenteditable="true"],[data-gesture-owner]')) return;
                drawerTouchStartRef.current = {
                  x: e.touches[0].clientX,
                  y: e.touches[0].clientY,
                  t: Date.now(),
                };
                drawerTouchTravelRef.current = { dx: 0, dy: 0 };
                setIsSwipingDrawer(false);
              }
            }}
            onTouchMove={(e) => {
              if (!drawerTouchStartRef.current || e.touches.length !== 1) return;
              const deltaX = e.touches[0].clientX - drawerTouchStartRef.current.x;
              const deltaY = e.touches[0].clientY - drawerTouchStartRef.current.y;
              const travel = drawerTouchTravelRef.current;
              if (Math.abs(deltaX) > Math.abs(travel.dx)) travel.dx = deltaX;
              if (Math.abs(deltaY) > Math.abs(travel.dy)) travel.dy = deltaY;
              // The panel follows the finger only once the drag reads as horizontal (twice as wide as it is
              // tall); anything more diagonal is left alone so scrolling the panel never drags it sideways.
              const edgeDelta = deltaX * (drawerSide === 'right' ? 1 : -1);
              if (edgeDelta > 8 && Math.abs(deltaX) >= Math.abs(deltaY) * 2) {
                setIsSwipingDrawer(true);
                setDrawerSwipeX(Math.max(0, edgeDelta));
              }
            }}
            onTouchEnd={() => {
              const start = drawerTouchStartRef.current;
              const { dx, dy } = drawerTouchTravelRef.current;
              const elapsed = start ? Date.now() - start.t : 0;
              const distance = Math.abs(dx);
              // A swipe closes the panel; a sloppy sideways tap does not. All three have to hold: the drag
              // travels 80px or more, it is dominantly horizontal (twice as wide as it is tall), and it is
              // fast enough to read as a swipe (0.3px per ms, or 160px however slowly it was dragged).
              const travelled = distance >= 80;
              const horizontal = distance >= Math.abs(dy) * 2;
              const velocity = elapsed > 0 ? distance / elapsed : 0;
              const deliberate = velocity >= 0.3 || distance >= 160;
              if (travelled && horizontal && deliberate) {
                setAppLangMenuOpen(false);
                setRightDrawerOpen(false);
              }
              setDrawerSwipeX(0);
              setIsSwipingDrawer(false);
              drawerTouchStartRef.current = null;
              drawerTouchTravelRef.current = { dx: 0, dy: 0 };
            }}
            onTouchCancel={() => {
              setDrawerSwipeX(0);
              setIsSwipingDrawer(false);
              drawerTouchStartRef.current = null;
              drawerTouchTravelRef.current = { dx: 0, dy: 0 };
            }}
            style={{
              transform: sideSwitching
                ? `translateX(${drawerSide === 'right' ? '100%' : '-100%'})`
                : drawerSwipeX > 0
                  ? `translateX(${drawerSwipeX * (drawerSide === 'right' ? 1 : -1)}px)`
                  : undefined,
              transition: isSwipingDrawer ? 'none' : 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
              direction: appLang === 'ar' ? 'rtl' : 'ltr',
            }}
            className={`relative w-72 sm:w-80 max-w-[85vw] h-dvh max-h-dvh overflow-hidden bg-white dark:bg-[#161922] ${drawerSide === 'right' ? 'border-l' : 'border-r'} border-slate-200 dark:border-[#252C3A] shadow-2xl z-10 flex flex-col animate-in ${drawerSide === 'right' ? 'slide-in-from-right' : 'slide-in-from-left'} duration-200`}
          >
            {/* Drawer Header: 4 Squircle Buttons (Language, Theme, Random Accent, Palette) + Close Button */}
            {/* Every side here is direction-driven: the close button holds the inline start and the icon group takes the inline end, so the two UI languages mirror by construction. */}
            <div className="relative flex items-center justify-between gap-2 px-3.5 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] border-b border-slate-200/80 dark:border-[#252C3A]">
              {/* Close Drawer Button */}
              <button
                type="button"
                onClick={() => {
                  setAppLangMenuOpen(false);
                  setThemeSubmenuOpen(false);
                  setPaletteSubmenuOpen(false);
                  setFontSubmenuOpen(false);
                  setOpenVariantSlot(null);
                  setRightDrawerOpen(false);
                }}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2533] transition cursor-pointer shrink-0"
                aria-label="Close drawer"
              >
                <X className="w-4.5 h-4.5" />
              </button>

              <div className="flex items-center gap-1.5 min-w-0">
                {/* 5. Default Font Picker */}
                <button
                  id="drawer-font-btn"
                  type="button"
                  onClick={() => {
                    if (!fontSubmenuOpen) setOpenVariantSlot(null);
                    setFontSubmenuOpen((prev) => !prev);
                    setPaletteSubmenuOpen(false);
                    setThemeSubmenuOpen(false);
                    setAppLangMenuOpen(false);
                  }}
                  className={`w-9.5 h-9.5 rounded-2xl flex items-center justify-center transition cursor-pointer shrink-0 border ${
                    fontSubmenuOpen
                      ? 'bg-slate-200 dark:bg-[#252F42] border-[var(--accent-primary)]/70 shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200/80 dark:bg-[#1C2333] dark:hover:bg-[#242E40] border-slate-200/80 dark:border-[#2A3446]'
                  }`}
                  title={t('font_btn_title')}
                  aria-label="Choose app font"
                >
                  <FontIcon style={{ color: 'var(--accent-fg)' }} className="w-5 h-5" />
                </button>
              {/* 4. Accent Color Palette Picker */}
                <button
                  id="drawer-accent-palette-btn"
                  type="button"
                  onClick={() => {
                    if (paletteSubmenuOpen) setOpenVariantSlot(null);
                    setPaletteSubmenuOpen((prev) => !prev);
                    setThemeSubmenuOpen(false);
                    setAppLangMenuOpen(false);
                    setFontSubmenuOpen(false);
                  }}
                  className={`w-9.5 h-9.5 rounded-2xl flex items-center justify-center transition cursor-pointer shrink-0 border ${
                    paletteSubmenuOpen
                      ? 'bg-slate-200 dark:bg-[#252F42] border-[var(--accent-primary)]/70 shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200/80 dark:bg-[#1C2333] dark:hover:bg-[#242E40] border-slate-200/80 dark:border-[#2A3446]'
                  }`}
                  title={t('accent_color_palette')}
                  aria-label="Choose accent color"
                >
                  <Palette style={{ color: 'var(--accent-fg)' }} className="w-5 h-5" />
                </button>

                {/* 3. Random Accent Color Picker */}
                <button
                  id="drawer-random-accent-btn"
                  type="button"
                  onClick={handleRandomAccentColor}
                  className="w-9.5 h-9.5 rounded-2xl flex items-center justify-center transition cursor-pointer shrink-0 border bg-slate-100 hover:bg-slate-200/80 dark:bg-[#1C2333] dark:hover:bg-[#242E40] border-slate-200/80 dark:border-[#2A3446] active:scale-95"
                  title={t('pick_random_accent_color')}
                  aria-label="Pick random accent color"
                >
                  <Paintbrush style={{ color: 'var(--accent-fg)' }} className="w-5 h-5" />
                </button>

                {/* 2. Theme Mode Button (Day, Night, Black Hole) */}
                <button
                  id="drawer-theme-btn"
                  type="button"
                  onClick={() => {
                    setThemeSubmenuOpen((prev) => !prev);
                    setAppLangMenuOpen(false);
                    setPaletteSubmenuOpen(false);
                    setFontSubmenuOpen(false);
                    setOpenVariantSlot(null);
                  }}
                  className={`w-9.5 h-9.5 rounded-2xl flex items-center justify-center transition cursor-pointer shrink-0 border ${
                    themeSubmenuOpen
                      ? 'bg-slate-200 dark:bg-[#252F42] border-[var(--accent-primary)]/70 shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200/80 dark:bg-[#1C2333] dark:hover:bg-[#242E40] border-slate-200/80 dark:border-[#2A3446]'
                  }`}
                  title={t('change_app_theme_day_night')}
                  aria-label="Change app theme"
                >
                  <Contrast style={{ color: 'var(--accent-fg)' }} className="w-5 h-5" />
                </button>

                {/* 1. App Language Button */}
                <button
                  id="drawer-language-btn"
                  type="button"
                  onClick={() => {
                    setAppLangMenuOpen((prev) => !prev);
                    setThemeSubmenuOpen(false);
                    setPaletteSubmenuOpen(false);
                    setFontSubmenuOpen(false);
                    setOpenVariantSlot(null);
                  }}
                  className={`w-9.5 h-9.5 rounded-2xl flex items-center justify-center transition cursor-pointer shrink-0 border ${
                    appLangMenuOpen
                      ? 'bg-slate-200 dark:bg-[#252F42] border-[var(--accent-primary)]/70 shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200/80 dark:bg-[#1C2333] dark:hover:bg-[#242E40] border-slate-200/80 dark:border-[#2A3446]'
                  }`}
                  title={t('change_app_language')}
                  aria-label="Change app language"
                >
                  <Languages style={{ color: 'var(--accent-fg)' }} className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Sub-menu Row: Default font (name, style, add / delete fonts) */}
            {fontSubmenuOpen && (
              <Deferred>
                <FontPanel targetLang={project.targetLang} uiLang={uiLang ?? appLang} sourceLang={project.sourceLang} />
              </Deferred>
            )}

            {/* Sub-menu Row: Language Options. Direction-driven: the add button holds the inline start and the tab
                strip takes the inline end, so the strip always sits under the language button in either UI language. */}
            {appLangMenuOpen && (
              <div className="px-4 py-2.5 flex items-center gap-3 border-b border-slate-200/80 dark:border-[#252C3A] bg-slate-50/70 dark:bg-[#141822]/60 animate-in fade-in duration-150">
                {addLangButton}
                <div className="flex-1 min-w-0 flex justify-end">
                <div
                  className="max-w-full flex items-center gap-6 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  onPointerDown={(e) => {
                    if (e.pointerType === 'mouse') langDrag.current = { x: e.clientX, left: e.currentTarget.scrollLeft };
                  }}
                  onPointerMove={(e) => {
                    if (langDrag.current) e.currentTarget.scrollLeft = langDrag.current.left - (e.clientX - langDrag.current.x);
                  }}
                  onPointerUp={() => (langDrag.current = null)}
                  onPointerLeave={() => (langDrag.current = null)}
                >
                {[...APP_LANGUAGES, ...customLangs.map((l) => ({ code: l.code, label: l.label }))].map((lang) => {
                  const isSelected = (uiLang ?? appLang) === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => {
                        onAppLangChange?.(lang.code);
                      }}
                      className={`relative pb-1 text-sm font-medium transition cursor-pointer shrink-0 whitespace-nowrap ${
                        isSelected
                          ? 'text-slate-900 dark:text-white font-semibold'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <span>{lang.label}</span>
                      {isSelected && (
                        <span className="absolute bottom-0 inset-x-0 h-0.5 bg-slate-900 dark:bg-white rounded-full" />
                      )}
                    </button>
                  );
                })}
                </div>
                </div>
              </div>
            )}

            {/* Sub-menu Row: Theme Options (نهار / ليل / ثقب أسود) matching mockup */}
            {themeSubmenuOpen && (
              <div className="px-4 py-2.5 flex items-center justify-end gap-6 border-b border-slate-200/80 dark:border-[#252C3A] bg-slate-50/70 dark:bg-[#141822]/60 animate-in fade-in duration-150">
                {THEME_OPTIONS_REVERSED.map((theme) => {
                  const isSelected = appTheme === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => handleSelectTheme(theme.id)}
                      className={`relative pb-1 text-sm font-medium transition cursor-pointer ${
                        isSelected
                          ? 'text-slate-900 dark:text-white font-semibold'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <span>{isAr ? theme.labelAr : theme.label}</span>
                      {isSelected && (
                        <span className="absolute bottom-0 inset-x-0 h-0.5 bg-slate-900 dark:bg-white rounded-full" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Sub-menu Row: Accent Color Palette Swatches matching mockup */}
            {paletteSubmenuOpen && (
              <div
                ref={paletteRowRef}
                data-gesture-owner
                className="px-4 py-2.5 flex items-start justify-between sm:justify-start sm:gap-4 border-b border-slate-200/80 dark:border-[#252C3A] bg-slate-50/70 dark:bg-[#141822]/60 animate-in fade-in duration-150"
              >
                {ACCENT_COLORS_REVERSED.map((c) => {
                  const isSelected = accentColor === c.id;
                  const variants = ACCENT_VARIANTS[c.id];
                  const variantIndex = accentVariantIndexes[c.id] ?? 0;
                  const isOpen = openVariantSlot === c.id;
                  return (
                    <div key={c.id} className="relative flex flex-col items-center">
                      <button
                        type="button"
                        onClick={() => {
                          const last = lastAccentDragEndRef.current;
                          if (last && last.id === c.id && Date.now() - last.time < 400) {
                            lastAccentDragEndRef.current = null;
                            return;
                          }
                          setAccentColor(c.id);
                          setOpenVariantSlot((prev) => (prev === c.id ? null : c.id));
                        }}
                        onPointerDown={(e) => {
                          accentDragRef.current = { id: c.id, startY: e.clientY, dragged: false, cycled: false };
                          try {
                            e.currentTarget.setPointerCapture(e.pointerId);
                          } catch (err) {
                            debugIgnored('accentVariants', err);
                          }
                        }}
                        onPointerMove={(e) => {
                          const d = accentDragRef.current;
                          if (!d || d.id !== c.id || d.cycled) return;
                          const dy = e.clientY - d.startY;
                          if (!d.dragged && Math.abs(dy) > 4) d.dragged = true;
                          // At most one shade change per drag gesture: dragging down moves to the next
                          // shade, dragging up moves to the previous one; further movement in the same
                          // gesture does nothing until the pointer is released and a new drag starts.
                          if (Math.abs(dy) >= ACCENT_DRAG_STEP_PX) {
                            cycleAccentVariant(c.id, dy > 0 ? 1 : -1);
                            d.cycled = true;
                          }
                        }}
                        onPointerUp={() => {
                          const d = accentDragRef.current;
                          if (d && d.id === c.id && d.dragged) {
                            lastAccentDragEndRef.current = { id: c.id, time: Date.now() };
                          }
                          accentDragRef.current = null;
                        }}
                        onPointerCancel={() => {
                          accentDragRef.current = null;
                        }}
                        style={{ backgroundColor: variants[variantIndex].primary, touchAction: 'none' }}
                        className={`w-6.5 h-6.5 rounded-full transition-[background-color,transform,box-shadow] duration-500 ease-out cursor-pointer flex items-center justify-center shrink-0 select-none ${
                          isSelected
                            ? 'scale-115 ring-2.5 ring-slate-900 dark:ring-white ring-offset-2 ring-offset-white dark:ring-offset-[#161922]'
                            : 'opacity-85 hover:opacity-100 hover:scale-105'
                        }`}
                        title={isAr ? `لون ${c.labelAr}` : `${c.label} accent`}
                        aria-label={isAr ? `اختيار اللون ${c.labelAr}` : `Set ${c.label} accent color`}
                      />
                      {isOpen && (
                        <div
                          data-accent-variant-menu
                          style={{ maxHeight: '60vh', overflowY: 'auto', overscrollBehavior: 'contain' }}
                          className="absolute top-full mt-2 z-20 flex flex-col gap-1.5 p-1.5 rounded-2xl bg-white dark:bg-[#1E232F] shadow-lg border border-slate-200/80 dark:border-[#2A3244] animate-in fade-in duration-150"
                        >
                          {/* Selection ring: a single element that slides between shades instead of jumping. */}
                          <div
                            aria-hidden
                            className="absolute rounded-full ring-2 ring-slate-900 dark:ring-white ring-offset-1 ring-offset-white dark:ring-offset-[#1E232F] transition-transform duration-300 ease-[cubic-bezier(0.65,0,0.35,1)] pointer-events-none"
                            style={{ width: '1.375rem', height: '1.375rem', top: '0.375rem', left: '0.375rem', transform: `translateY(${variantIndex * 28}px)` }}
                          />
                          {variants.map((v, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => selectAccentVariant(c.id, idx)}
                              style={{ backgroundColor: v.primary }}
                              className={`w-5.5 h-5.5 rounded-full transition cursor-pointer shrink-0 ${
                                idx === variantIndex ? 'opacity-100' : 'opacity-85 hover:opacity-100 hover:scale-105'
                              }`}
                              title={isAr ? `درجة ${idx + 1}` : `Shade ${idx + 1}`}
                              aria-label={isAr ? `اختيار درجة ${idx + 1} من ${c.labelAr}` : `Select shade ${idx + 1} of ${c.label}`}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Drawer Body: Import, Export, and Translate Providers Button */}
            <div
              ref={drawerScrollElRef}
              onScroll={(e) => {
                drawerScrollTopRef.current = e.currentTarget.scrollTop;
              }}
              className="p-5 pb-28 flex-1 min-h-0 overflow-y-auto no-scrollbar overscroll-contain touch-pan-y flex flex-col gap-3"
            >
              {/* Import Button */}
              <button
                id="drawer-import-btn"
                type="button"
                onClick={() => {
                  setAppLangMenuOpen(false);
                  setRightDrawerOpen(false);
                  onOpenImport();
                }}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-[#202634] dark:hover:bg-[#2A3244] border border-slate-200/80 dark:border-[#2F384B] text-slate-800 dark:text-slate-100 text-sm font-medium transition cursor-pointer shadow-xs shrink-0"
              >
                <Upload className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                <span data-i18n>{t('import')}</span>
              </button>

              {/* Export Button */}
              <button
                id="drawer-export-btn"
                type="button"
                onClick={() => {
                  setAppLangMenuOpen(false);
                  setRightDrawerOpen(false);
                  onOpenExport();
                }}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-[#0B57D0] hover:bg-[#0842A0] dark:bg-[#1EB996] dark:hover:bg-[#19A585] text-white text-sm font-semibold shadow-sm transition cursor-pointer shrink-0"
              >
                <Download className="w-4 h-4" />
                <span data-i18n>{t('export_xml')}</span>
              </button>

              {onOpenMultiLang && (
                <button
                  id="drawer-multilang-btn"
                  type="button"
                  onClick={() => {
                    setAppLangMenuOpen(false);
                    setRightDrawerOpen(false);
                    onOpenMultiLang();
                  }}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-slate-200/90 dark:border-[#2F384B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#202634] text-xs font-medium transition cursor-pointer shrink-0"
                >
                  <Archive className="w-4 h-4" aria-hidden="true" />
                  <span data-i18n>{t('multi_language_zip')}</span>
                </button>
              )}

              {onOpenUpdateSource && (
                <button
                  id="drawer-update-source-btn"
                  type="button"
                  onClick={() => {
                    setAppLangMenuOpen(false);
                    setRightDrawerOpen(false);
                    onOpenUpdateSource();
                  }}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-slate-200/90 dark:border-[#2F384B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#202634] text-xs font-medium transition cursor-pointer shrink-0"
                >
                  <FileDiff className="w-4 h-4" aria-hidden="true" />
                  <span data-i18n>{t('update_source_file')}</span>
                </button>
              )}

              <Deferred>
                <ProvidersPanel isAr={isAr} targetLang={project.targetLang} onChanged={() => setProvidersRevision((r) => r + 1)} />
              </Deferred>

              {/* Auto-Translate Option Toggle (Under Translate Providers) */}
              <button
                type="button"
                onClick={() => onToggleAutoTranslate?.(!autoTranslate)}
                role="switch"
                aria-checked={autoTranslate}
                id="drawer-auto-translate-toggle"
                className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border transition cursor-pointer shrink-0 select-none text-start ${
                  autoTranslate
                    ? 'bg-[#1EB996]/12 border-[#1EB996]/50 text-slate-900 dark:text-white'
                    : 'bg-slate-100/90 hover:bg-slate-200/70 dark:bg-[#202634] dark:hover:bg-[#2A3244] border-slate-200/90 dark:border-[#2F384B] text-slate-800 dark:text-slate-100'
                }`}
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0 overflow-hidden">
                  <Sparkles
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      autoTranslate ? 'text-[#1EB996]' : 'text-slate-400 dark:text-slate-400'
                    }`}
                  />
                  <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
                    <span data-i18n className="w-full text-xs sm:text-sm font-semibold leading-snug truncate">
                      {t('auto_translate')}
                    </span>
                    <span className="w-full text-[11px] text-slate-600 dark:text-slate-400 leading-snug truncate">
                      {isAr
                        ? `ترجمة تلقائية عبر ${getProviderDisplayName(activeProviderObj, isAr)}`
                        : `Auto-translate via ${activeProviderObj?.name || 'Google Translate'}`}
                    </span>
                  </div>
                </div>

                {/* Toggle Pill Switch */}
                <div
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                    autoTranslate
                      ? 'bg-[#1EB996]'
                      : 'bg-slate-300 dark:bg-[#343E52]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                      autoTranslate ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </div>
              </button>

              {/* Predictive words: grey completions taken from the machine translation of the source */}
              <button
                type="button"
                onClick={() => onTogglePredictiveWords?.(!predictiveWords)}
                role="switch"
                aria-checked={predictiveWords}
                id="drawer-predictive-words-toggle"
                className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border transition cursor-pointer shrink-0 select-none text-start ${
                  predictiveWords
                    ? 'bg-[#1EB996]/12 border-[#1EB996]/50 text-slate-900 dark:text-white'
                    : 'bg-slate-100/90 hover:bg-slate-200/70 dark:bg-[#202634] dark:hover:bg-[#2A3244] border-slate-200/90 dark:border-[#2F384B] text-slate-800 dark:text-slate-100'
                }`}
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0 overflow-hidden">
                  <TextCursorInput
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      predictiveWords ? 'text-[#1EB996]' : 'text-slate-400 dark:text-slate-400'
                    }`}
                  />
                  <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
                    <span data-i18n className="w-full text-xs sm:text-sm font-semibold leading-snug truncate">
                      {t('predict_next_words')}
                    </span>
                    <span data-i18n className="w-full text-[11px] text-slate-600 dark:text-slate-400 leading-snug truncate">
                      {t('space_accepts_backspace_rejects')}
                    </span>
                  </div>
                </div>
                <div
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                    predictiveWords ? 'bg-[#1EB996]' : 'bg-slate-300 dark:bg-[#343E52]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                      predictiveWords ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </div>
              </button>

              {/* Auto-correct: fixes punctuation, placeholders, tags and brackets before saving */}
              <button
                type="button"
                onClick={() => onToggleAutoCorrect?.(!autoCorrect)}
                role="switch"
                aria-checked={autoCorrect}
                id="drawer-auto-correct-toggle"
                className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border transition cursor-pointer shrink-0 select-none text-start ${
                  autoCorrect
                    ? 'bg-[#1EB996]/12 border-[#1EB996]/50 text-slate-900 dark:text-white'
                    : 'bg-slate-100/90 hover:bg-slate-200/70 dark:bg-[#202634] dark:hover:bg-[#2A3244] border-slate-200/90 dark:border-[#2F384B] text-slate-800 dark:text-slate-100'
                }`}
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0 overflow-hidden">
                  <SpellCheck
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      autoCorrect ? 'text-[#1EB996]' : 'text-slate-400 dark:text-slate-400'
                    }`}
                  />
                  <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
                    <span data-i18n className="w-full text-xs sm:text-sm font-semibold leading-snug truncate">
                      {t('auto_correct')}
                    </span>
                    <span data-i18n className="w-full text-[11px] text-slate-600 dark:text-slate-400 leading-snug truncate">
                      {t('turn_off_to_type_freely')}
                    </span>
                  </div>
                </div>
                <div
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                    autoCorrect ? 'bg-[#1EB996]' : 'bg-slate-300 dark:bg-[#343E52]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                      autoCorrect ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </div>
              </button>

              <Deferred>
                <TranslationStatsSection project={project} isAr={isAr} onSelectString={onSelectString} onResetItemHistory={onResetItemHistory} onClose={() => setRightDrawerOpen(false)} />
              </Deferred>
              <Deferred>
                <QaSection project={project} isAr={isAr} onSelectString={onSelectString} onClose={() => setRightDrawerOpen(false)} />
              </Deferred>

              {onOpenShortcuts && (
                <button
                  id="drawer-shortcuts-btn"
                  type="button"
                  onClick={() => {
                    setRightDrawerOpen(false);
                    onOpenShortcuts();
                  }}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-slate-200/90 dark:border-[#2F384B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#202634] text-xs font-medium transition cursor-pointer shrink-0"
                >
                  <Keyboard className="w-4 h-4" aria-hidden="true" />
                  <span data-i18n>{t('keyboard_shortcuts')}</span>
                </button>
              )}

              <PWAInstallButton appLang={appLang} />

              <DemoBanner isAr={isAr} placement="settings" />
            </div>
          </aside>
          {addLangOpen && (
            <Deferred>
              <AddLanguageModal
                activeCode={uiLang ?? appLang}
                onClose={() => setAddLangOpen(false)}
                onAdded={(code) => onAppLangChange?.(code)}
                onRemoved={() => onAppLangChange?.('en')}
              />
            </Deferred>
          )}
        </div>
      )}

    </>
  );
};

export const Header = React.memo(HeaderBase);
