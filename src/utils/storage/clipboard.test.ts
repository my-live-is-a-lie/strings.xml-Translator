// @vitest-environment jsdom
// The clipboard is the one input the app cannot verify itself: if a read fails, the only honest answer is to
// say so. These tests pin which reader runs on which platform and that a failed copy reports failure.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ isNative: vi.fn(), read: vi.fn() }));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.isNative() } }));
vi.mock('@capacitor/clipboard', () => ({ Clipboard: { read: () => native.read() } }));

import { readClipboardText } from './clipboard';
import { copyTextToClipboard } from './storage';

beforeEach(() => {
  native.isNative.mockReset();
  native.read.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('readClipboardText', () => {
  it('reads through the native plugin on Android instead of the web API', async () => {
    native.isNative.mockReturnValue(true);
    native.read.mockResolvedValue({ value: 'from the phone' });
    const webRead = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { readText: webRead } });

    await expect(readClipboardText()).resolves.toBe('from the phone');
    expect(native.read).toHaveBeenCalledTimes(1);
    expect(webRead).not.toHaveBeenCalled();
  });

  it('reads through the web API in a browser', async () => {
    native.isNative.mockReturnValue(false);
    const webRead = vi.fn().mockResolvedValue('from the browser');
    vi.stubGlobal('navigator', { clipboard: { readText: webRead } });

    await expect(readClipboardText()).resolves.toBe('from the browser');
    expect(webRead).toHaveBeenCalledTimes(1);
    expect(native.read).not.toHaveBeenCalled();
  });

  it('reads an empty clipboard as empty, not as a failure', async () => {
    native.isNative.mockReturnValue(true);
    // The Android and iOS plugins reject with this message when there is no text to read.
    native.read.mockRejectedValue(new Error('There is no data on the clipboard'));

    await expect(readClipboardText()).resolves.toBe('');
  });

  it('passes a refused read on to the caller instead of inventing text', async () => {
    native.isNative.mockReturnValue(false);
    vi.stubGlobal('navigator', {
      clipboard: {
        readText: () => Promise.reject(new Error('NotAllowedError')),
      },
    });

    await expect(readClipboardText()).rejects.toThrow('NotAllowedError');
  });
});

describe('copyTextToClipboard', () => {
  it('reports a copy that failed in both paths', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('blocked')) } });
    const execCommand = vi.fn().mockReturnValue(false);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });

    await expect(copyTextToClipboard('text')).resolves.toBe(false);
    expect(execCommand).toHaveBeenCalledTimes(1);
  });
});
