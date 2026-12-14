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

// A tab left open across a deploy asks for a chunk hash the new build no longer has. The import fails with
// one of these messages, and a single reload picks up the build that does have it.
const STALE_CHUNK = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;
// Where the last automatic reload is stamped, so a build that is genuinely broken cannot loop the page.
const RELOAD_STAMP = 'chunk-reload-at';
const RELOAD_GUARD_MS = 30_000;

function reloadIfStaleChunk(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (!STALE_CHUNK.test(message)) return;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_STAMP) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return;
    sessionStorage.setItem(RELOAD_STAMP, String(Date.now()));
  } catch {
    // No session storage: leave the page alone rather than risk a reload loop.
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
          reloadIfStaleChunk(error);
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
