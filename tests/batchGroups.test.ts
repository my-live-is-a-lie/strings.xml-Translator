import { describe, expect, it, vi } from 'vitest';
import { canStartAnother, runBatchGroups } from '../src/utils/batchCore';

const groups = [['a'], ['b'], ['c']];

describe('canStartAnother', () => {
  it('allows a request only if it can end inside the budget', () => {
    expect(canStartAnother(0, 25000, 55000, 30000)).toBe(true);
    expect(canStartAnother(0, 25000, 55000, 30001)).toBe(false);
  });
});

describe('runBatchGroups', () => {
  it('sends every group in order and hands over each answer', async () => {
    const got: string[] = [];
    await runBatchGroups({ groups, send: async (g) => g[0].toUpperCase(), onAnswer: (_g, r) => { got.push(r); } });
    expect(got).toEqual(['A', 'B', 'C']);
  });

  it('keeps earlier answers and stops at a later failure without throwing', async () => {
    const got: string[] = [];
    const onFailure = vi.fn();
    const send = vi.fn(async (g: string[]) => {
      if (g[0] === 'b') throw new Error('boom');
      return g[0];
    });
    await runBatchGroups({ groups, send, onFailure, onAnswer: (_g, r) => { got.push(r); } });
    expect(got).toEqual(['a']);
    expect(send).toHaveBeenCalledTimes(2);
    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it('throws when the very first group fails, so the caller can show the error', async () => {
    const onFailure = vi.fn();
    await expect(
      runBatchGroups({ groups, send: async () => { throw new Error('bad key'); }, onFailure, onAnswer: () => {} })
    ).rejects.toThrow('bad key');
    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it('stops when onAnswer says so or shouldStop turns true, sending nothing more', async () => {
    const send = vi.fn(async (g: string[]) => g[0]);
    await runBatchGroups({ groups, send, onAnswer: () => false });
    expect(send).toHaveBeenCalledTimes(1);
    send.mockClear();
    let n = 0;
    await runBatchGroups({ groups, send, shouldStop: () => n++ >= 1, onAnswer: () => {} });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not start a group that could end after the budget, but always sends the first', async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn(async (g: string[]) => {
        vi.advanceTimersByTime(40000);
        return g[0];
      });
      await runBatchGroups({ groups, send, timeoutMs: 25000, budgetMs: 55000, onAnswer: () => {} });
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
