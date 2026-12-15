/**
 * Whether the translation engine's code failed to arrive.
 *
 * The engine is loaded on demand now, so a tab left open across a deploy can ask for a chunk the new build no
 * longer has. That is not a problem with the user's text or their key, and the app cannot retry its way out of
 * it: the banner says so and offers a reload.
 *
 * It does not reload on its own. The editor keeps a draft of the string being typed, and the project write
 * that carries it is debounced, so a reload in the middle of a translation press can throw away text the user
 * typed. The banner puts that decision in front of them instead.
 */
let failed = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // A listener that throws must not keep the others from hearing it.
    }
  }
}

export function getEngineLoadFailed(): boolean {
  return failed;
}

export function subscribeEngineLoadFailed(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Records that the engine code did not load. Repeats change nothing: the banner is already up. */
export function reportEngineLoadFailure(): void {
  if (failed) return;
  failed = true;
  notify();
}

/** The engine arrived after all (a retry, or the network came back): the banner leaves by itself. */
export function clearEngineLoadFailure(): void {
  if (!failed) return;
  failed = false;
  notify();
}

/** For tests: forget a failure, as a fresh page would. */
export function resetEngineLoadFailed(): void {
  failed = false;
}
