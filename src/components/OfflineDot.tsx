import React, { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/i18n';

interface Props {
  appLang?: 'ar' | 'en';
}

const PROBE_URL = 'https://translate.googleapis.com/generate_204';
const PROBE_TIMEOUT_MS = 4000;
/** Probes closer together than this share the first one: a burst of events must not become a burst of requests. */
const PROBE_GAP_MS = 5000;

/**
 * The page has one probe, not one per dot: the header mounts the dot twice, and both ask in the same moment.
 * Holding it here also means an answer is reused by whichever dot asks next inside the gap.
 */
let sharedProbe: { startedAt: number; answer: Promise<boolean> } | null = null;

/** Forgets the last probe, so a case starts from a page that has not asked yet. The tests call this. */
export const forgetSharedProbe = (): void => {
  sharedProbe = null;
};

/** One real request, rate limited for the whole page and shared with whatever asks in the same moment. */
const probeConnection = (): Promise<boolean> => {
  const now = Date.now();
  if (sharedProbe && now - sharedProbe.startedAt < PROBE_GAP_MS) return sharedProbe.answer;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const answer = fetch(`${PROBE_URL}?_=${now}`, {
    mode: 'no-cors',
    cache: 'no-store',
    signal: controller.signal,
  })
    .then(() => true)
    .catch(() => false)
    .finally(() => clearTimeout(timeout));
  sharedProbe = { startedAt: now, answer };
  return answer;
};

/**
 * Small status dot: tap it and it widens for a few seconds to say whether the app is online, then shrinks back.
 *
 * It is only on screen while the connection is down, so it never polls. The browser's own `offline` and
 * `online` events drive it, the first load is confirmed once, a tap asks once, and coming back to a tab that
 * is showing the dot asks once. Those requests check the connection for real, because a WebView can report
 * online while requests still fail.
 */
export const OfflineDot: React.FC<Props> = ({ appLang: _appLang = 'ar' }) => {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onlineRef = useRef(online);
  const mounted = useRef(true);

  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const apply = (value: boolean) => {
      if (alive) setOnline(value);
    };

    // The browser knows the connection dropped, so nothing has to be checked to show the dot.
    const onOffline = () => apply(false);
    // It can also be wrong the other way, so a recovered connection is confirmed before the dot goes away.
    const onOnline = () => {
      // Only a recovered connection needs confirming: an `online` while the dot is down says nothing new.
      const wasOffline = !onlineRef.current;
      apply(true);
      if (wasOffline) void probeConnection().then(apply);
    };
    // A tab that comes back to the front while the dot is up asks once, in case the event never arrived.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || onlineRef.current) return;
      void probeConnection().then(apply);
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    // navigator.onLine is true behind a Wi-Fi that has no internet, which is a case this dot exists for,
    // so the first load is confirmed once instead of being taken at its word.
    if (typeof navigator === 'undefined' || navigator.onLine) void probeConnection().then(apply);
    return () => {
      alive = false;
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      if (collapseTimer.current) clearTimeout(collapseTimer.current);
    };
  }, []);

  const toggle = () => {
    void probeConnection().then((ok) => {
      if (mounted.current) setOnline(ok);
    });
    if (collapseTimer.current) clearTimeout(collapseTimer.current);
    setExpanded(true);
    collapseTimer.current = setTimeout(() => setExpanded(false), 3000);
  };

  const label = online ? t('online') : t('offline');

  // Only ever shown while offline; it disappears again as soon as connectivity is confirmed.
  if (online) return null;

  return (
    <button
      type="button"
      id="offline-dot-btn"
      onClick={toggle}
      aria-label={label}
      className="inline-flex items-center justify-center gap-2 h-9 min-w-9 px-3 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60 cursor-pointer overflow-hidden transition-all duration-300"
    >
      <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-red-500" />
      <span
        className={`text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap overflow-hidden transition-all duration-300 ${
          expanded ? 'max-w-44 opacity-100' : 'max-w-0 opacity-0 -ms-2'
        }`}
      >
        {label}
      </span>
    </button>
  );
};
