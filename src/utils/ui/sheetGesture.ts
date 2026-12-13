/**
 * The decisions behind the sheet handle at the bottom of a dialog, kept as plain functions so the gesture
 * can be tested without a browser: how far the finger has to travel, how the dialog resists a downward pull,
 * and whether letting go closes it.
 */

/** Rubber band: grows quickly at first, then resists more and more, never passing `limit`. */
export const rubberBand = (distance: number, limit = 60): number => {
  if (!Number.isFinite(distance) || distance <= 0) return 0;
  return limit * (1 - 1 / ((distance * 0.5) / limit + 1));
};

/**
 * How far the finger has to travel before letting go closes the dialog: a share of the dialog's own height,
 * kept between a floor and a ceiling. A flat number made a short landscape sheet impossible to close and a
 * tall one a long haul.
 */
export const closeThreshold = (dialogHeight: number): number => {
  const share = Number.isFinite(dialogHeight) && dialogHeight > 0 ? dialogHeight * 0.28 : 110;
  return Math.round(Math.min(150, Math.max(72, share)));
};

export interface SheetRelease {
  /** How far above where it started the finger is at the moment it lets go, in px (negative = below). */
  dy: number;
  /** Last measured speed, px per ms, positive upwards. */
  velocity: number;
  /** From closeThreshold(). */
  threshold: number;
  /** True for a cancelled pointer or a lost capture: those always spring back. */
  cancelled: boolean;
}

/** A release closes the dialog when it was not cancelled and either travelled past the threshold or flicked. */
export const shouldClose = ({ dy, velocity, threshold, cancelled }: SheetRelease): boolean => {
  if (cancelled) return false;
  if (dy >= threshold) return true;
  return velocity > 0.5 && dy > 30;
};

/** A press that never really moved: the finger may drift a few pixels and still be a tap. */
export const TAP_SLOP = 8;
/** And it has to be short: a long hold that ends in place is not a tap either. */
export const TAP_MAX_MS = 500;

/** True when the press stayed within the slop for a short time, i.e. a tap rather than a drag. */
export const isTap = ({ maxDist, elapsedMs }: { maxDist: number; elapsedMs: number }): boolean =>
  Number.isFinite(maxDist) && maxDist < TAP_SLOP && elapsedMs <= TAP_MAX_MS;
