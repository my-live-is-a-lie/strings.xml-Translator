/**
 * A chunk request can fail for two very different reasons, and the browser reports both with the same
 * message: the build on the server changed (a tab left open across a deploy asks for a hash that is gone),
 * or the network hiccuped. Only the first is fixed by reloading.
 *
 * Shared by the screen boundary (`Deferred`) and the engine loader, so both recognise the case the same way
 * and both reload at most once per guard window.
 */
const CHUNK_LOAD_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;
// Where the last automatic reload is stamped, so a broken build cannot loop the page.
const RELOAD_STAMP = 'chunk-reload-at';
const RELOAD_GUARD_MS = 30_000;

/** True when an error is the browser refusing to fetch a chunk, rather than the code inside it failing. */
export function isChunkLoadFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return CHUNK_LOAD_FAILURE.test(message);
}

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

/**
 * Reloads the page when a chunk failed because the build changed under it, and does nothing otherwise.
 * Resolves true when it reloaded, so a caller can tell the user something different when it did not.
 */
export async function reloadIfStaleChunk(error: unknown): Promise<boolean> {
  if (!isChunkLoadFailure(error)) return false;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_STAMP) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return false;
  } catch {
    // No session storage: leave the page alone rather than risk a reload loop.
    return false;
  }
  if (!(await buildChangedOnServer())) return false;
  try {
    sessionStorage.setItem(RELOAD_STAMP, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
