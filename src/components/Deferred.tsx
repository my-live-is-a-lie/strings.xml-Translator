import React, { Component, Suspense, type ReactNode } from 'react';

/**
 * The boundary for one screen that loads on demand (a dialog, the editor, the table view).
 *
 * The fallback is empty on purpose: the screen is either a dialog that was closed a moment ago or a panel
 * that fills its own box, so showing a spinner or a placeholder would only add a flash to the page. The
 * boundary is per screen, so a chunk that is still downloading never replaces the app shell around it.
 */

// A tab left open across a deploy asks for a chunk hash the new build no longer has. The import fails with
// one of these messages, and a single reload picks up the build that does have it.
const STALE_CHUNK = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;
// Where the last automatic reload is stamped, so a build that is genuinely broken cannot loop the page.
const RELOAD_STAMP = 'chunk-reload-at';
const RELOAD_GUARD_MS = 30_000;

interface BoundaryProps {
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

class ScreenBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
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

  render() {
    // The screen that failed is dropped and everything around it keeps working.
    return this.state.failed ? null : this.props.children;
  }
}

export const Deferred: React.FC<{ children: ReactNode }> = ({ children }) => (
  <ScreenBoundary>
    <Suspense fallback={null}>{children}</Suspense>
  </ScreenBoundary>
);

/**
 * One more try for a chunk import that failed, before the screen is dropped: a request can fail on a flaky
 * connection without the build being wrong. Wrapped around the factory given to `React.lazy`, which asks
 * for it again with this loader.
 */
export function withRetry<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return load();
    });
}
