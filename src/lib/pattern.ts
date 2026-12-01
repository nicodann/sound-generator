/**
 * Pure pattern logic: no audio, no DOM. Every function returns a new state,
 * so it plugs straight into a React reducer.
 */

export const GROUPS = 4;
export const MAX_STEPS_PER_GROUP = 12;

/** How likely a drum is to hit on the first step of a group vs the other steps (0–1). */
export interface Density {
  beat: number;
  offbeat: number;
}

export interface PatternState {
  stepsPerGroup: number;
  /** rows[track][step] */
  rows: boolean[][];
  /**
   * Each row's steps in a ranked order, with every "on" step ahead of every
   * "off" step. A density slider at k means exactly the first k are on, so
   * dragging up adds notes, dragging down removes them, and the same notes
   * come back each time.
   */
  order: number[][];
}

export const totalSteps = (s: PatternState) => GROUPS * s.stepsPerGroup;
export const countOn = (row: boolean[]) => row.filter(Boolean).length;

function weight(d: Density, step: number, stepsPerGroup: number) {
  return step % stepsPerGroup === 0 ? d.beat : d.offbeat;
}

/**
 * Builds a row's order from the row. Within the "on" and "off" groups, steps
 * are shuffled with a bias toward the drum's likely steps, so raising density
 * adds e.g. kicks on group starts first, and lowering it removes the unlikely
 * notes first.
 */
function buildOrder(row: boolean[], d: Density, stepsPerGroup: number): number[] {
  // Weighted shuffle: lower key = more likely, so it sorts earlier
  const key = row.map(
    (_, s) => -Math.log(1 - Math.random()) / Math.max(weight(d, s, stepsPerGroup), 1e-6),
  );
  const byKey = (a: number, b: number) => key[a] - key[b];
  const steps = [...row.keys()];
  return [...steps.filter((s) => row[s]).sort(byKey), ...steps.filter((s) => !row[s]).sort(byKey)];
}

function withRows(rows: boolean[][], stepsPerGroup: number, densities: Density[]): PatternState {
  return {
    stepsPerGroup,
    rows,
    order: rows.map((row, ti) => buildOrder(row, densities[ti], stepsPerGroup)),
  };
}

/** The starter beat, by track name. */
const PRESET: Record<string, number[]> = {
  Kick: [0, 4, 8, 12],
  Snare: [4, 12],
  "Hi-hat": [0, 2, 4, 6, 8, 10, 12, 14],
  "Open hat": [15],
};

export function initialPattern(tracks: { name: string; density: Density }[]): PatternState {
  const stepsPerGroup = 4;
  const rows = tracks.map((t) => {
    const row: boolean[] = Array(GROUPS * stepsPerGroup).fill(false);
    PRESET[t.name]?.forEach((s) => (row[s] = true));
    return row;
  });
  return withRows(rows, stepsPerGroup, tracks.map((t) => t.density));
}

/**
 * Paints one cell. The step moves to the on/off boundary of the row's order:
 * a note just added is the first to go when density drops, and a note just
 * erased is the first to come back.
 */
export function setCell(state: PatternState, ti: number, step: number, on: boolean): PatternState {
  if (state.rows[ti][step] === on) return state;
  const row = [...state.rows[ti]];
  row[step] = on;
  const list = state.order[ti].filter((s) => s !== step);
  const n = countOn(row);
  list.splice(on ? n - 1 : n, 0, step);
  return replaceRow(state, ti, row, list);
}

/** Turns on exactly the first `count` steps of the row's order (the density slider). */
export function setRowCount(state: PatternState, ti: number, count: number): PatternState {
  const row: boolean[] = Array(totalSteps(state)).fill(false);
  state.order[ti].slice(0, count).forEach((s) => (row[s] = true));
  return replaceRow(state, ti, row, state.order[ti]);
}

// Range of the random density each roll picks, relative to the drum's built-in chances
const ROLL_DENSITY_MIN = 0.25;
const ROLL_DENSITY_MAX = 2;

/** Rolls a new row at a random density of its own, biased by the drum's character. */
export function randomizeRow(state: PatternState, ti: number, d: Density): PatternState {
  const scale = ROLL_DENSITY_MIN + Math.random() * (ROLL_DENSITY_MAX - ROLL_DENSITY_MIN);
  const n = totalSteps(state);
  const row = Array.from(
    { length: n },
    (_, s) => Math.random() < weight(d, s, state.stepsPerGroup) * scale,
  );
  // Never leave the row empty: that reads as "the button did nothing"
  if (!row.includes(true)) row[Math.floor(Math.random() * n)] = true;
  return replaceRow(state, ti, row, buildOrder(row, d, state.stepsPerGroup));
}

/** Changes the group size, moving each hit to the nearest step in the new grid. */
export function resize(state: PatternState, stepsPerGroup: number, densities: Density[]): PatternState {
  if (stepsPerGroup === state.stepsPerGroup) return state;
  const n = GROUPS * stepsPerGroup;
  const rows = state.rows.map((row) => {
    const next: boolean[] = Array(n).fill(false);
    row.forEach((on, s) => {
      if (on) next[Math.round((s * stepsPerGroup) / state.stepsPerGroup) % n] = true;
    });
    return next;
  });
  return withRows(rows, stepsPerGroup, densities);
}

export function clearAll(state: PatternState, densities: Density[]): PatternState {
  return withRows(
    state.rows.map((row) => row.map(() => false)),
    state.stepsPerGroup,
    densities,
  );
}

/** Each row's share of notes that are on (0–1), for starting a global-density drag. */
export function rowFractions(state: PatternState): number[] {
  const n = totalSteps(state);
  return state.rows.map((row) => countOn(row) / n);
}

/**
 * Global density: scales every row together from `fractions` (taken when the drag
 * started, so rounding doesn't drift), keeping their relative busyness. Rows fill
 * toward full as the global share rises and thin toward empty as it falls.
 */
export function scaleAll(state: PatternState, fractions: number[], target: number): PatternState {
  const g0 = fractions.reduce((a, b) => a + b, 0) / fractions.length;
  const n = totalSteps(state);
  return fractions.reduce((acc, f, ti) => {
    const next =
      target >= g0
        ? g0 < 1 ? f + ((1 - f) * (target - g0)) / (1 - g0) : 1
        : g0 > 0 ? (f * target) / g0 : 0;
    return setRowCount(acc, ti, Math.round(next * n));
  }, state);
}

function replaceRow(state: PatternState, ti: number, row: boolean[], order: number[]): PatternState {
  return {
    ...state,
    rows: state.rows.map((r, i) => (i === ti ? row : r)),
    order: state.order.map((o, i) => (i === ti ? order : o)),
  };
}
