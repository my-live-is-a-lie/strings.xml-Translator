import { Capacitor } from '@capacitor/core';

/**
 * Reads the clipboard. The Web Clipboard API is unreliable inside the Capacitor WebView (Android rejects
 * navigator.clipboard.readText() without a native permission grant), so the native Clipboard plugin reads it
 * there; the web API stays for browsers.
 *
 * Throws when the clipboard cannot be read at all. Callers must not paste anything in that case: a paste that
 * silently substitutes text the user did not copy is worse than a paste that says it could not read.
 */
export async function readClipboardText(): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const { Clipboard: NativeClipboard } = await import('@capacitor/clipboard');
    const { value } = await NativeClipboard.read();
    return value || '';
  }
  return navigator.clipboard.readText();
}
