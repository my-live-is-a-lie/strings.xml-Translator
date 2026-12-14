/**
 * What a paste attempt got. Kept apart from the editor so the decision can be tested without mounting it:
 * a failed read must never turn into a paste, and an empty clipboard must not be reported as a failure.
 */
export type PasteOutcome =
  | { kind: 'paste'; text: string }
  | { kind: 'empty' }
  | { kind: 'failed' };

/** Runs the clipboard read and says what the editor should do with the answer. */
export async function readPasteOutcome(read: () => Promise<string>): Promise<PasteOutcome> {
  try {
    const text = await read();
    if (!text) return { kind: 'empty' };
    return { kind: 'paste', text };
  } catch {
    return { kind: 'failed' };
  }
}
