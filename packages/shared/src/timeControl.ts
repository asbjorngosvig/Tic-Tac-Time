/**
 * Time controls are plain data. Every schedule ends in a +0 phase (moves past the last step get
 * no increment): the game has no draws, so a clock that never runs down could loop forever.
 */

export const TIME_CONTROL_IDS = ['bullet', 'standard', 'rapid'] as const;
export type TimeControlId = (typeof TIME_CONTROL_IDS)[number];

export interface IncrementStep {
  /** Last player move number (inclusive) this step applies to. */
  throughMove: number;
  ms: number;
}

export interface TimeControl {
  id: TimeControlId;
  name: string;
  initialMs: number;
  /** Ordered by `throughMove`; moves after the last step get +0. Empty = no increment. */
  increments: readonly IncrementStep[];
}

export const TIME_CONTROLS: Readonly<Record<TimeControlId, TimeControl>> = {
  bullet: {
    id: 'bullet',
    name: 'Bullet',
    initialMs: 5_000,
    increments: [{ throughMove: 10, ms: 1000 }],
  },
  standard: {
    id: 'standard',
    name: 'Standard',
    initialMs: 10_000,
    increments: [
      { throughMove: 10, ms: 2000 },
      { throughMove: 30, ms: 1000 },
    ],
  },
  rapid: {
    id: 'rapid',
    name: 'Rapid',
    initialMs: 30_000,
    increments: [],
  },
};

export const DEFAULT_TIME_CONTROL: TimeControlId = 'standard';

/** Increment for a player's n-th move (counted per player, starting at 1). */
export function incrementForMove(tc: TimeControl, playerMoveNumber: number): number {
  for (const step of tc.increments) {
    if (playerMoveNumber <= step.throughMove) return step.ms;
  }
  return 0;
}

const seconds = (ms: number): string => String(ms / 1000);

/** Short label, e.g. "10 s · +2/+1", "5 s · +1", "30 s · +0". */
export function timeControlLabel(tc: TimeControl): string {
  const inc = tc.increments.length
    ? tc.increments.map((s) => `+${seconds(s.ms)}`).join('/')
    : '+0';
  return `${seconds(tc.initialMs)} s · ${inc}`;
}

/** Longer description, e.g. "+2 s on moves 1–10, +1 s on moves 11–30, then +0". */
export function describeIncrements(tc: TimeControl): string {
  if (!tc.increments.length) return 'no increment';
  let from = 1;
  const parts = tc.increments.map((s) => {
    const part = `+${seconds(s.ms)} s on moves ${from}–${s.throughMove}`;
    from = s.throughMove + 1;
    return part;
  });
  return `${parts.join(', ')}, then +0`;
}
