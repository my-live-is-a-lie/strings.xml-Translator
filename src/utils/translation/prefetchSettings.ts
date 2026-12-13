// The two saved settings of "Suggest also translates the next strings": on or off (off by default) and how
// many strings go in the one extra request (5 to 25, 10 by default).
import { useSyncExternalStore } from 'react';

export const PREFETCH_MIN = 5;
export const PREFETCH_MAX = 25;
/** How long the explanation under the switch stays visible after it is turned on. */
export const PREFETCH_HINT_MS = 15_000;
export const PREFETCH_DEFAULT = 10;
const ENABLED_KEY = 'app_prefetch_enabled_v1';
const COUNT_KEY = 'app_prefetch_count_v1';

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === ENABLED_KEY || e.key === COUNT_KEY) cb();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
};

export function clampPrefetchCount(n: unknown): number {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return PREFETCH_DEFAULT;
  return Math.min(PREFETCH_MAX, Math.max(PREFETCH_MIN, Math.round(v)));
}

export function getPrefetchEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPrefetchEnabled(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
  } catch {
    // ignore: the setting then lasts until the page closes
  }
  emit();
}

export function getPrefetchCount(): number {
  try {
    const raw = localStorage.getItem(COUNT_KEY);
    return raw === null ? PREFETCH_DEFAULT : clampPrefetchCount(raw);
  } catch {
    return PREFETCH_DEFAULT;
  }
}

export function setPrefetchCount(n: number): void {
  try {
    localStorage.setItem(COUNT_KEY, String(clampPrefetchCount(n)));
  } catch {
    // ignore
  }
  emit();
}

export const usePrefetchEnabled = () => useSyncExternalStore(subscribe, getPrefetchEnabled);
export const usePrefetchCount = () => useSyncExternalStore(subscribe, getPrefetchCount);
