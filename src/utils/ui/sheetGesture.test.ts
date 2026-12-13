import { describe, expect, it } from 'vitest';
import { TAP_MAX_MS, TAP_SLOP, closeThreshold, isTap, rubberBand, shouldClose } from './sheetGesture';

describe('rubberBand', () => {
  it('starts at nothing and never passes the limit', () => {
    expect(rubberBand(0)).toBe(0);
    expect(rubberBand(-40)).toBe(0);
    expect(rubberBand(400)).toBeLessThan(60);
    expect(rubberBand(100000)).toBeLessThan(60);
  });

  it('grows with the pull but less than the pull itself', () => {
    expect(rubberBand(20)).toBeGreaterThan(0);
    expect(rubberBand(60)).toBeGreaterThan(rubberBand(20));
    expect(rubberBand(60)).toBeLessThan(60);
  });
});

describe('closeThreshold', () => {
  it('scales with the dialog and stays between the floor and the ceiling', () => {
    expect(closeThreshold(800)).toBe(150);
    expect(closeThreshold(300)).toBe(84);
    expect(closeThreshold(100)).toBe(72);
    expect(closeThreshold(0)).toBe(110);
    expect(closeThreshold(Number.NaN)).toBe(110);
  });
});

describe('shouldClose', () => {
  const base = { dy: 0, velocity: 0, threshold: 110, cancelled: false };

  it('closes once the drag reaches the threshold', () => {
    expect(shouldClose({ ...base, dy: 110 })).toBe(true);
    expect(shouldClose({ ...base, dy: 109 })).toBe(false);
  });

  it('closes on a short fast flick, but not a slow short drag', () => {
    expect(shouldClose({ ...base, dy: 40, velocity: 0.6 })).toBe(true);
    expect(shouldClose({ ...base, dy: 40, velocity: 0.2 })).toBe(false);
    expect(shouldClose({ ...base, dy: 20, velocity: 2 })).toBe(false);
  });

  it('never closes a cancelled drag, however far it went', () => {
    expect(shouldClose({ ...base, dy: 400, velocity: 3, cancelled: true })).toBe(false);
  });
});

describe('isTap', () => {
  it('is a tap only while the press stays inside the slop and short', () => {
    expect(isTap({ maxDist: 0, elapsedMs: 80 })).toBe(true);
    expect(isTap({ maxDist: TAP_SLOP - 1, elapsedMs: TAP_MAX_MS })).toBe(true);
    expect(isTap({ maxDist: TAP_SLOP, elapsedMs: 80 })).toBe(false);
    expect(isTap({ maxDist: 60, elapsedMs: 80 })).toBe(false);
    expect(isTap({ maxDist: 2, elapsedMs: TAP_MAX_MS + 1 })).toBe(false);
  });
});
