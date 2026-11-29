// Daily API usage meter. Counts today's requests, tokens and characters per provider/model.
// Only aggregated totals are kept (never text, translations or keys), in localStorage under one key
// together with the local date. When the date changes (device midnight) the totals start from zero.
// All recording goes through UsageSink, so a longer history could replace the daily sink later
// without touching any caller.
import { useSyncExternalStore } from 'react';

export interface UsageRecord {
  providerType: string;
  model?: string;
  /** Source characters sent (exact, counted here). */
  chars: number;
  inputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
  ms?: number;
}

export interface UsageRow {
  providerType: string;
  model: string;
  requests: number;
  chars: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  /** True when tokens come from the provider's own reply. */
  hasTokens: boolean;
}

export interface UsageLast {
  at: number;
  providerType: string;
  model: string;
  chars: number;
  tokens: number | null;
  /** Input and output (output includes thinking) tokens; null when the provider reports none. */
  inputTokens: number | null;
  outputTokens: number | null;
  ms: number | null;
}

export interface UsageTotals {
  requests: number;
  chars: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
}

export interface UsageSink {
  record(r: UsageRecord): void;
  totals(): UsageTotals;
  byModel(): UsageRow[];
  last(): UsageLast | null;
  reset(): void;
}

interface Stored {
  date: string;
  rows: Record<string, UsageRow>;
  last: UsageLast | null;
}

// "app_" keys stay in localStorage; other keys are moved into IndexedDB at startup (see storage.ts)
const KEY = 'app_usage_meter_daily_v1';
const SHOW_KEY = 'app_usage_meter_show_line_v1';

export function localDateKey(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function emptyDay(): Stored {
  return { date: localDateKey(), rows: {}, last: null };
}

function readStored(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Stored;
      if (p && typeof p.date === 'string' && p.rows && typeof p.rows === 'object' && !Array.isArray(p.rows)) {
        // A different local date means a new day: start from zero.
        if (p.date !== localDateKey()) return emptyDay();
        // Keep only well-formed rows; a damaged entry must never break rendering or recording.
        const rows: Record<string, UsageRow> = {};
        for (const [k, v] of Object.entries(p.rows)) {
          if (!v || typeof v !== 'object') continue;
          const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
          rows[k] = {
            providerType: typeof v.providerType === 'string' ? v.providerType : k.split('|')[0],
            model: typeof v.model === 'string' ? v.model : '',
            requests: n(v.requests),
            chars: n(v.chars),
            inputTokens: n(v.inputTokens),
            outputTokens: n(v.outputTokens),
            thinkingTokens: n(v.thinkingTokens),
            hasTokens: v.hasTokens === true,
          };
        }
        const l = p.last as Partial<UsageLast> | null | undefined;
        const opt = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
        const last: UsageLast | null =
          l && typeof l === 'object'
            ? {
                at: opt(l.at) ?? 0,
                providerType: typeof l.providerType === 'string' ? l.providerType : '',
                model: typeof l.model === 'string' ? l.model : '',
                chars: opt(l.chars) ?? 0,
                tokens: opt(l.tokens),
                inputTokens: opt(l.inputTokens),
                outputTokens: opt(l.outputTokens),
                ms: opt(l.ms),
              }
            : null;
        return { date: p.date, rows, last };
      }
    }
  } catch {
    // unreadable data: start a fresh day
  }
  return emptyDay();
}

const listeners = new Set<() => void>();
let version = 0;
let midnightTimer: ReturnType<typeof setTimeout> | null = null;

function emit() {
  version++;
  listeners.forEach((l) => l());
}

function scheduleMidnight() {
  if (midnightTimer || typeof window === 'undefined') return;
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  midnightTimer = setTimeout(() => {
    midnightTimer = null;
    emit(); // readers re-check the date, so a page left open resets on screen too
    scheduleMidnight();
  }, Math.max(1000, next.getTime() - now.getTime()));
}

function write(s: Stored) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // storage full or blocked: the meter simply stops persisting
  }
}

export const dailyUsageSink: UsageSink = {
  record(r) {
    const s = readStored(); // re-read every time: other tabs share this meter, and midnight may have passed
    const model = r.model || '';
    const k = `${r.providerType}|${model}`;
    const row =
      s.rows[k] ??
      ({
        providerType: r.providerType,
        model,
        requests: 0,
        chars: 0,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        hasTokens: false,
      } as UsageRow);
    row.requests += 1;
    row.chars += r.chars || 0;
    if (r.inputTokens != null || r.outputTokens != null) {
      row.hasTokens = true;
      row.inputTokens += r.inputTokens || 0;
      row.outputTokens += r.outputTokens || 0;
      row.thinkingTokens += r.thinkingTokens || 0;
    }
    s.rows[k] = row;
    const tokens =
      r.inputTokens != null || r.outputTokens != null
        ? (r.inputTokens || 0) + (r.outputTokens || 0) + (r.thinkingTokens || 0)
        : null;
    s.last = {
      at: Date.now(),
      providerType: r.providerType,
      model,
      chars: r.chars || 0,
      tokens,
      inputTokens: tokens == null ? null : r.inputTokens || 0,
      outputTokens: tokens == null ? null : (r.outputTokens || 0) + (r.thinkingTokens || 0),
      ms: r.ms ?? null,
    };
    write(s);
    emit();
  },
  totals() {
    const t: UsageTotals = { requests: 0, chars: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
    for (const row of Object.values(readStored().rows)) {
      t.requests += row.requests;
      t.chars += row.chars;
      t.inputTokens += row.inputTokens;
      t.outputTokens += row.outputTokens;
      t.thinkingTokens += row.thinkingTokens;
    }
    return t;
  },
  byModel() {
    return Object.values(readStored().rows).sort((a, b) => b.requests - a.requests);
  },
  last() {
    return readStored().last;
  },
  reset() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // ignore
    }
    emit();
  },
};

/** Records one request; never throws, so a metering problem can never break a translation. */
export function recordUsage(r: UsageRecord): void {
  try {
    dailyUsageSink.record(r);
  } catch {
    // ignore
  }
}

if (typeof window !== 'undefined') {
  // Another tab on this device changed the meter or the setting.
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === SHOW_KEY) emit();
  });
  scheduleMidnight();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Re-renders when the meter changes; returns a snapshot of today's numbers. */
export function useDailyUsage() {
  useSyncExternalStore(subscribe, () => version);
  const t = dailyUsageSink.totals();
  return { totals: t, rows: dailyUsageSink.byModel(), last: dailyUsageSink.last() };
}

// ---------- "Show usage line" setting (a saved preference, hidden by default) ----------

export function getShowUsageLine(): boolean {
  try {
    return localStorage.getItem(SHOW_KEY) === '1';
  } catch {
    return false;
  }
}

export function setShowUsageLine(on: boolean): void {
  try {
    localStorage.setItem(SHOW_KEY, on ? '1' : '0');
  } catch {
    // ignore
  }
  emit();
}

export function useShowUsageLine(): boolean {
  return useSyncExternalStore(subscribe, getShowUsageLine);
}

// ---------- Open-the-details-panel signal (the line's "Details" link and the icon panel's link) ----------

const OPEN_EVENT = 'usage-meter-open';
export function openUsagePanel(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}
export function onOpenUsagePanel(cb: () => void): () => void {
  window.addEventListener(OPEN_EVENT, cb);
  return () => window.removeEventListener(OPEN_EVENT, cb);
}

/** Whole number with thousands separators (Latin digits in both languages). */
export function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** 9800 -> "9.8K" / "9.8 ألف"; 1,200,000 -> "1.2M"; small numbers stay exact. */
export function compactCount(n: number, thousand: string, million = 'M'): string {
  if (n < 10000) return formatCount(n);
  const fmt = (v: number) => (v >= 100 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, ''));
  const join = (num: string, unit: string) => (/^[A-Za-z]$/.test(unit) ? `${num}${unit}` : `${num} ${unit}`);
  return n >= 1e6 || Math.round(n / 1000) >= 1000 ? join(fmt(n / 1e6), million) : join(fmt(n / 1000), thousand);
}
