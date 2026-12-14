import React, { Suspense, useEffect, useState, type ReactNode } from 'react';

/**
 * The boundary for one screen that loads on demand (a dialog, the editor, the table view).
 *
 * The fallback is empty on purpose: the screen is either a dialog that was closed a moment ago or a panel
 * that fills its own box, so showing a spinner or a placeholder would only add a flash to the page. The
 * boundary is per screen, so a screen that suspends never replaces the app shell around it.
 *
 * It catches nothing else: a bug inside a screen goes up to the app's own error screen (`main.tsx`), which
 * has its reload button, instead of being swallowed here.
 */
export const Deferred: React.FC<{ children: ReactNode }> = ({ children }) => (
  <Suspense fallback={null}>{children}</Suspense>
);

// A chunk request can fail for two very different reasons, and the browser reports both with the same
// message: the build on the server changed (a tab left open across a deploy asks for a hash that is gone),
// or the network hiccuped. Only the first is fixed by reloading.
const CHUNK_LOAD_FAILURE = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;
// Where the last automatic reload is stamped, so a broken build cannot loop the page.
const RELOAD_STAMP = 'chunk-reload-at';
const RELOAD_GUARD_MS = 30_000;

/** The entry chunk this page loaded, read from its own `<script type="module">`. */
function loadedEntryPath(): string | null {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
  return script ? new URL(script.src, document.baseURI).pathname : null;
}

/** The entry chunk named in a page's HTML. */
function entryPathIn(html: string): string | null {
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/\btype=["']module["']/i.test(tag)) continue;
    const src = tag.match(/\bsrc=["']([^"']+)["']/i)?.[1];
    if (src) return new URL(src, document.baseURI).pathname;
  }
  return null;
}

/**
 * True only when the server now serves a different build than the one this page loaded. A page that cannot
 * be fetched at all (a real outage) answers false: reloading would only lose the screen for nothing.
 */
async function buildChangedOnServer(): Promise<boolean> {
  const loaded = loadedEntryPath();
  if (!loaded) return false;
  try {
    const response = await fetch(document.baseURI, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return false;
    const served = entryPathIn(await response.text());
    return served !== null && served !== loaded;
  } catch {
    return false;
  }
}

async function reloadIfStaleChunk(error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  if (!CHUNK_LOAD_FAILURE.test(message)) return;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_STAMP) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return;
  } catch {
    // No session storage: leave the page alone rather than risk a reload loop.
    return;
  }
  if (!(await buildChangedOnServer())) return;
  try {
    sessionStorage.setItem(RELOAD_STAMP, String(Date.now()));
  } catch {
    return;
  }
  window.location.reload();
}

/** The screen's code did not arrive: one short line and a retry, in the place the screen would have been. */
const ScreenFailed: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <div
    role="status"
    className="flex flex-wrap items-center justify-center gap-2 p-3 text-xs text-slate-500 dark:text-slate-400"
  >
    <span>تعذر تحميل هذا الجزء / This part did not load</span>
    <button
      type="button"
      onClick={onRetry}
      className="px-2.5 py-1 rounded-full border border-slate-300 dark:border-slate-600 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
    >
      إعادة المحاولة / Try again
    </button>
  </div>
);

type ScreenModule<P> = { default: React.ComponentType<P> };

/**
 * `React.lazy` for one screen, with the two things a chunk fetched over the network needs:
 *
 * - The import is tried twice before the screen is reported as failed.
 * - A screen that failed can be asked for again. The failure stays on screen as a short line with a retry
 *   button, because `React.lazy` keeps a failed import for the life of the page: re-opening the dialog would
 *   do nothing until a manual reload. Here the retry starts a fresh request.
 *
 * A screen that has already loaded is drawn on the first frame, so re-opening a dialog never flashes.
 */
export function lazyScreen<P extends object>(load: () => Promise<ScreenModule<P>>): React.ComponentType<P> {
  let cached: React.ComponentType<P> | null = null;

  const LazyScreen = (props: P) => {
    // The initializer is a function on purpose: useState would call a bare component function to get an initial value.
    const [Screen, setScreen] = useState<React.ComponentType<P> | null>(() => cached);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
      if (Screen || failed) return;
      let alive = true;
      const loadWithRetry = async (): Promise<ScreenModule<P>> => {
        try {
          return await load();
        } catch {
          // One more try before the screen is reported as failed: a request can fail on a flaky connection.
          await new Promise((resolve) => setTimeout(resolve, 400));
          return load();
        }
      };
      loadWithRetry()
        .then((module) => {
          if (!alive) return;
          cached = module.default;
          setScreen(() => module.default);
        })
        .catch((error: unknown) => {
          if (!alive) return;
          setFailed(true);
          void reloadIfStaleChunk(error);
        });
      return () => {
        alive = false;
      };
    }, [Screen, failed, attempt]);

    if (Screen) return <Screen {...props} />;
    if (failed) {
      return (
        <ScreenFailed
          onRetry={() => {
            setFailed(false);
            setAttempt((count) => count + 1);
          }}
        />
      );
    }
    return null;
  };
  LazyScreen.displayName = 'LazyScreen';
  return LazyScreen;
}
