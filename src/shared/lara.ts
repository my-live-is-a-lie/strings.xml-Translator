// What the browser's direct provider calls and the server's key-forwarding route both say about Lara, and the
// one name they give DeepL in an error. Only this vocabulary is common: each side keeps its own transport, its
// own fetch and its own timeout base, which is why those stay where they are.

/** Extra Lara translate options chosen on the provider card: Think mode (reasoning) and its effort. */
export interface LaraTranslateExtras {
  reasoning?: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  instructions?: string[];
  noTrace?: boolean;
  style?: 'faithful' | 'fluid' | 'creative';
}

/** Think (reasoning) answers are much slower, so it gets a longer timeout; Standard keeps the normal one. */
export const LARA_THINK_TIMEOUT_MS = 60000;

/** The connection timeout each caller brings: the browser waits longer than the server route does. */
export function laraTimeoutMs(connectionTimeoutMs: number, extras?: LaraTranslateExtras): number {
  return extras?.reasoning ? LARA_THINK_TIMEOUT_MS : connectionTimeoutMs;
}

export function laraTranslateOptions(connectionTimeoutMs: number, extras?: LaraTranslateExtras) {
  return {
    timeoutInMillis: laraTimeoutMs(connectionTimeoutMs, extras),
    ...(extras?.instructions?.length ? { instructions: extras.instructions } : {}),
    ...(extras?.noTrace ? { noTrace: true } : {}),
    ...(extras?.style ? { style: extras.style } : {}),
    ...(extras?.reasoning
      ? { reasoning: true, ...(extras.reasoningEffort ? { reasoningEffort: extras.reasoningEffort } : {}) }
      : {}),
  };
}

export function parseLaraCredentials(raw: string): { id?: string; secret?: string; singleToken?: string } {
  const cleaned = raw.trim();

  // 1. JSON object format: {"id":"...", "secret":"..."}
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, string>;
      const id = parsed.id || parsed.accessKeyId || parsed.access_key_id || parsed.LARA_ACCESS_KEY_ID;
      const secret =
        parsed.secret || parsed.accessKeySecret || parsed.access_key_secret || parsed.LARA_ACCESS_KEY_SECRET;
      if (id && secret) {
        return { id: String(id).trim(), secret: String(secret).trim() };
      }
    } catch {
      // Fall through to the other formats
    }
  }

  // 2. Environment variable paste format: LARA_ACCESS_KEY_ID=... LARA_ACCESS_KEY_SECRET=...
  const envIdMatch = cleaned.match(/LARA_ACCESS_KEY_ID\s*=\s*["']?([^\s"']+)["']?/i);
  const envSecretMatch = cleaned.match(/LARA_ACCESS_KEY_SECRET\s*=\s*["']?([^\s"']+)["']?/i);
  if (envIdMatch?.[1] && envSecretMatch?.[1]) {
    return { id: envIdMatch[1].trim(), secret: envSecretMatch[1].trim() };
  }

  // 3. Delimited format: id:secret, id|secret, id,secret, or "id secret" (DeepL ":fx" keys excluded)
  if (!cleaned.endsWith(':fx')) {
    for (const sep of [':', '|', ',']) {
      const idx = cleaned.indexOf(sep);
      if (idx > 0 && idx < cleaned.length - 1) {
        const id = cleaned.slice(0, idx).trim();
        const secret = cleaned.slice(idx + 1).trim();
        if (id && secret) {
          return { id, secret };
        }
      }
    }
    const parts = cleaned.split(/\s+/);
    if (parts.length === 2 && parts[0] && parts[1]) {
      return { id: parts[0].trim(), secret: parts[1].trim() };
    }
  }

  return { singleToken: cleaned };
}

export function laraTargetFor(targetLang: string): string {
  const lower = targetLang.toLowerCase();
  if (lower === 'zh-rcn') return 'zh-CN';
  if (lower === 'zh-rtw') return 'zh-TW';
  if (lower === 'pt-rbr') return 'pt-BR';
  return lower.split('-')[0];
}

/**
 * The providers both callers can reach. Gemini is not here: the browser calls it straight from the page with
 * the user's own key, while the server route never carries it, so its own list adds it and the server's does
 * not. Keeping that difference visible is the point of this list being shared rather than copied.
 */
export const SHARED_PROVIDER_TYPES = ['lara', 'deepl', 'libretranslate'] as const;
export type SharedProviderType = (typeof SHARED_PROVIDER_TYPES)[number];

/** The name DeepL goes by in an error, so the browser and the server never phrase it differently. */
export const DEEPL_ERROR_NAME = 'DeepL';
