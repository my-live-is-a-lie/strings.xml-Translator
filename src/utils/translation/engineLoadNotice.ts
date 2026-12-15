import { reloadIfStaleChunk } from '../ui/staleChunk';

/**
 * Whether the translation engine's code failed to arrive.
 *
 * The engine is loaded on demand now, so a tab left open across a deploy can ask for a chunk the new build no
 * longer has. That is not a problem with the user's text or their key, and it cannot fix itself: the banner
 * says so and offers a reload.
 */
let failed = false;
const listeners = new Set<() => void>();

export function getEngineLoadFailed(): boolean {
  return failed;
}

export function subscribeEngineLoadFailed(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Records that the engine code did not load, and tries the one thing that fixes the stale-build case: a
 * reload, but only when the server is serving a different build than the one this page loaded.
 */
export function reportEngineLoadFailure(error: unknown): void {
  if (!failed) {
    failed = true;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A listener that throws must not keep the others from hearing it.
      }
    }
  }
  void reloadIfStaleChunk(error);
}

/** For tests: forget a failure, as a fresh page would. */
export function resetEngineLoadFailed(): void {
  failed = false;
}
