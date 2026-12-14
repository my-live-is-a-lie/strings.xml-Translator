import { describe, expect, it, vi } from 'vitest';
import { readPasteOutcome } from './pasteTarget';

// The paste button decides here, so a failed read can never reach the editor's writer.
describe('readPasteOutcome', () => {
  it('hands the text over when the clipboard was read', async () => {
    await expect(readPasteOutcome(() => Promise.resolve('copied text'))).resolves.toEqual({
      kind: 'paste',
      text: 'copied text',
    });
  });

  it('says the clipboard was empty rather than failed', async () => {
    await expect(readPasteOutcome(() => Promise.resolve(''))).resolves.toEqual({ kind: 'empty' });
  });

  it('reports a refused read as a failure, with no text to paste', async () => {
    const read = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    await expect(readPasteOutcome(read)).resolves.toEqual({ kind: 'failed' });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
