import { API_BASE, isNativeApp } from './translatorCore';
import { fetchWithTimeout } from '../../shared/translateCore';

/**
 * Whether this build can run the providers that need the translation server.
 *
 * `serverProvidersAvailable()` answers whether the app *expects* a server (same origin on the web, or
 * `VITE_API_BASE` in the app), which is true on a published static build that has none. This probe asks the
 * server itself, once per session, and keeps three answers apart:
 *
 * - `server`: the health route answered as the server does.
 * - `no-server`: the host answered, but not as the translation server (a static host replies 404/405, or its
 *   own HTML page), so a key provider cannot run here.
 * - `unknown`: no answer at all - offline, blocked, or too slow. That says nothing about the build, so the
 *   user is never told the build has no server on this answer.
 *
 * The probe runs only when something asks for it (opening a provider form, or a provider call that needs the
 * server), never at start-up, and the answer is kept for the session.
 */
export type ServerState = 'server' | 'no-server' | 'unknown';

/** Long enough for a warm local answer, short enough to stay out of the way of a form opening. */
const PROBE_TIMEOUT_MS = 2500;

let cached: ServerState | null = null;
let inflight: Promise<ServerState> | null = null;

/** Forgets the session answer. Used when the user asks again, and by tests. */
export function resetServerCapability(): void {
  cached = null;
  inflight = null;
}

/** The answer already known for this session, or null before the first probe. */
export function cachedServerState(): ServerState | null {
  return cached;
}

/** True for a provider whose calls go through the translation server. Gemini calls Google directly. */
export function providerNeedsServer(type: string | undefined | null): boolean {
  const engine = (type ?? '').trim().toLowerCase();
  if (!engine || engine === 'auto' || engine === 'gemini') return false;
  // The free engines are called directly from the browser and never need the server.
  if (engine === 'google' || engine === 'mymemory') return false;
  return true;
}

function remember(state: ServerState): ServerState {
  cached = state;
  inflight = null;
  return state;
}

/** Asks the translation server whether it is there. One probe per session; concurrent callers share it. */
export function probeTranslationServer(): Promise<ServerState> {
  if (cached) return Promise.resolve(cached);
  if (inflight) return inflight;
  // The Android app calls the key providers straight from the device, so there is nothing to warn about.
  if (isNativeApp()) return Promise.resolve(remember('server'));
  inflight = (async (): Promise<ServerState> => {
    try {
      const res = await fetchWithTimeout(
        `${API_BASE}/health`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        PROBE_TIMEOUT_MS
      );
      if (!res.ok) {
        // A host without the route answers 404 or 405; anything else is a server having a bad moment.
        return remember(res.status === 404 || res.status === 405 ? 'no-server' : 'unknown');
      }
      const body = (await res.json().catch(() => null)) as { status?: string } | null;
      // A static host answers its own index.html for an unknown path, which parses as nothing.
      return remember(body?.status === 'ok' ? 'server' : 'no-server');
    } catch {
      return remember('unknown');
    }
  })();
  return inflight;
}
