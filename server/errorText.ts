// How a failed provider call is worded for the user, and how it is logged without the key.
// Kept in its own module so the route branches and their tests share one wording.
import { log } from './observability';

/** Turns network and timeout errors into a clear message; other errors already carry a readable message. */
export function toUserMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return 'انتهت مهلة الاتصال بالمزود، حاول لاحقاً / The provider timed out, try again later.';
    }
    if (/Address not allowed/i.test(err.message)) {
      return 'عنوان الخادم غير مسموح (شبكة داخلية) / The server address is not allowed (internal network).';
    }
    if (/ENOTFOUND/i.test(err.message)) {
      return 'تعذّر العثور على الخادم، تحقق من العنوان / Server not found, check the address.';
    }
    if (err instanceof TypeError || /fetch failed/i.test(err.message)) {
      return 'تعذّر الاتصال بالمزود من الخادم / Could not reach the provider from the server.';
    }
    return err.message;
  }
  return fallback;
}

/** Logs only the error message, never the request (which contains the user's key). */
export function logProviderError(scope: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  log('error', 'provider_error', { scope, message: message.slice(0, 300) });
}
