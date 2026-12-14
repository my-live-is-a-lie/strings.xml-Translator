import { Capacitor } from '@capacitor/core';

/**
 * Reads the clipboard. The Web Clipboard API is unreliable inside the Capacitor WebView (Android rejects
 * navigator.clipboard.readText() without a native permission grant), so the native Clipboard plugin reads it
 * there; the web API stays for browsers.
 *
 * Throws when the clipboard cannot be read at all. Callers must not paste anything in that case: a paste that
 * silently substitutes text the user did not copy is worse than a paste that says it could not read.
 */
/** What the plugin rejects with when the clipboard holds no text (Android ClipboardPlugin.read, iOS one). */
const EMPTY_CLIPBOARD_MESSAGE = 'There is no data on the clipboard';

export async function readClipboardText(): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const { Clipboard: NativeClipboard } = await import('@capacitor/clipboard');
    try {
      const { value } = await NativeClipboard.read();
      return value || '';
    } catch (err) {
      // The plugin rejects instead of answering with an empty value when there is nothing to read, and an
      // empty clipboard is not a failure: only a real refusal is passed on.
      if (err instanceof Error && err.message.includes(EMPTY_CLIPBOARD_MESSAGE)) return '';
      throw err;
    }
  }
  return navigator.clipboard.readText();
}
