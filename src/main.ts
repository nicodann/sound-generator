import * as Tone from "tone";
import { createTracks } from "./drums";
import { download, toMidi, toWav, type Snapshot } from "./export";
import "./style.css";

const GROUPS = 4;
const MAX_STEPS_PER_GROUP = 12;

// Ticks per beat. 27720 = lcm(1..12), so every group size from 1 to 12
// divides a beat into a whole number of ticks and timing stays exact.
const transport = Tone.getTransport();
transport.PPQ = 27720;
transport.bpm.value = 110;

const tracks = createTracks();

let stepsPerGroup = 4;
let totalSteps = GROUPS * stepsPerGroup;

// pattern[track][step]
let pattern: boolean[][] = tracks.map(() => Array(totalSteps).fill(false));

// Starter beat
const preset: Record<string, number[]> = {
  Kick: [0, 4, 8, 12],
  Snare: [4, 12],
  "Hi-hat": [0, 2, 4, 6, 8, 10, 12, 14],
  "Open hat": [15],
};
tracks.forEach((t, i) => preset[t.name]?.forEach((s) => (pattern[i][s] = true)));

// ---- Grid UI ----
const grid = document.querySelector<HTMLElement>("#grid")!;
let stepCells: HTMLButtonElement[][] = [];
let lastStep = -1;

function clearPlayhead() {
  if (lastStep >= 0) stepCells[lastStep]?.forEach((c) => c.classList.remove("playing"));
  lastStep = -1;
}

function renderGrid() {
  grid.replaceChildren();
  stepCells = Array.from({ length: totalSteps }, () => []);
  lastStep = -1;

  // Shrink cells when there are many steps so the bar stays a sensible width
  const size = Math.max(14, Math.min(32, Math.floor(640 / totalSteps)));
  grid.style.setProperty("--cell-size", `${size}px`);

  tracks.forEach((track, ti) => {
    const row = document.createElement("div");
    row.className = "row";

    const label = document.createElement("span");
    label.className = "label";
    label.textContent = track.name;
    row.append(label);

    const steps = document.createElement("div");
    steps.className = "steps";
    // The first column of each group after the first is wider, for a gap between groups
    steps.style.gridTemplateColumns = Array.from({ length: totalSteps }, (_, s) =>
      s > 0 && s % stepsPerGroup === 0 ? "calc(var(--cell-size) + 6px)" : "var(--cell-size)",
    ).join(" ");
    for (let s = 0; s < totalSteps; s++) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cell";
      cell.setAttribute(
        "aria-label",
        `${track.name} group ${Math.floor(s / stepsPerGroup) + 1} step ${(s % stepsPerGroup) + 1}`,
      );
      if (s % stepsPerGroup === 0) cell.classList.add("beat");
      cell.classList.toggle("on", pattern[ti][s]);
      cell.dataset.track = String(ti);
      cell.dataset.step = String(s);
      // Mouse and touch are handled by the drag-painting below; this covers keyboard (Enter/Space)
      cell.addEventListener("click", (e) => {
        if (e.detail === 0) setCell(cell, !pattern[ti][s]);
      });
      steps.append(cell);
      stepCells[s].push(cell);
    }
    row.append(steps);

    const vol = document.createElement("input");
    vol.type = "range";
    vol.min = "-40";
    vol.max = "6";
    vol.step = "1";
    vol.value = String(track.channel.volume.value);
    vol.className = "vol";
    vol.title = "Volume";
    vol.addEventListener("input", () => (track.channel.volume.value = Number(vol.value)));

    const mute = document.createElement("button");
    mute.type = "button";
    mute.className = "mute";
    mute.textContent = "M";
    mute.title = "Mute";
    mute.classList.toggle("active", track.channel.mute);
    mute.addEventListener("click", () => {
      track.channel.mute = !track.channel.mute;
      mute.classList.toggle("active", track.channel.mute);
    });

    const dice = document.createElement("button");
    dice.type = "button";
    dice.className = "dice";
    dice.textContent = "⚄";
    dice.title = `Randomize ${track.name}`;
    dice.setAttribute("aria-label", `Randomize ${track.name}`);
    dice.addEventListener("click", () => randomizeTrack(ti));

    const density = document.createElement("input");
    density.type = "range";
    density.min = "0";
    density.max = "2";
    density.step = "0.05";
    density.value = String(rowDensity[ti]);
    density.className = "density";
    density.setAttribute("aria-label", `${track.name} density`);
    const showDensity = () => (density.title = `Density ${Math.round(rowDensity[ti] * 100)}%`);
    showDensity();
    density.addEventListener("input", () => {
      rowDensity[ti] = Number(density.value);
      showDensity();
      applyDensity(ti);
    });

    row.append(dice, mini("dens", density), mini("vol", vol), mute);
    grid.append(row);
  });
}

/** Wraps a slider with a small caption so the two sliders in each row are told apart. */
function mini(caption: string, input: HTMLInputElement) {
  const label = document.createElement("label");
  label.className = "mini";
  label.append(caption, input);
  return label;
}

// ---- Density & randomize ----
// Multipliers on each drum's built-in density: one per row, plus one global.
const rowDensity = tracks.map(() => 1);
let globalDensity = 1;

/** Current chance (0–1) of a hit at this cell. */
function chance(ti: number, s: number) {
  const { beat, offbeat } = tracks[ti].density;
  const base = s % stepsPerGroup === 0 ? beat : offbeat;
  return Math.min(1, base * rowDensity[ti] * globalDensity);
}

/**
 * Every cell has a fixed random threshold, and it is on when threshold < chance.
 * Moving a density slider re-evaluates this, so raising density only ever adds
 * notes and lowering it only removes them — the same ones come back each time.
 */
let thresholds: number[][] = [];

/** A threshold that agrees with the cell's current state, so nothing jumps until density moves. */
function fitThreshold(ti: number, s: number) {
  const p = chance(ti, s);
  thresholds[ti][s] = pattern[ti][s] ? Math.random() * p : p + Math.random() * (1 - p);
}

function fitAllThresholds() {
  thresholds = pattern.map((row) => row.map(() => 0));
  pattern.forEach((row, ti) => row.forEach((_, s) => fitThreshold(ti, s)));
}
fitAllThresholds();

function updateRowCells(ti: number) {
  grid.children[ti]
    ?.querySelectorAll<HTMLElement>(".cell")
    .forEach((c, s) => c.classList.toggle("on", pattern[ti][s]));
}

/** Re-applies density to a row using its existing thresholds. */
function applyDensity(ti: number) {
  pattern[ti].forEach((_, s) => (pattern[ti][s] = thresholds[ti][s] < chance(ti, s)));
  updateRowCells(ti);
}

// Range of the random density each roll picks (same scale as the sliders)
const ROLL_DENSITY_MIN = 0.25;
const ROLL_DENSITY_MAX = 2;

/**
 * Rolls a new row at a random density of its own — the sliders don't affect it.
 * Afterwards the sliders thin out or fill in from this new pattern.
 */
function randomizeTrack(ti: number) {
  const { beat, offbeat } = tracks[ti].density;
  const scale = ROLL_DENSITY_MIN + Math.random() * (ROLL_DENSITY_MAX - ROLL_DENSITY_MIN);
  const row = pattern[ti];
  row.forEach(
    (_, s) => (row[s] = Math.random() < (s % stepsPerGroup === 0 ? beat : offbeat) * scale),
  );
  // Never leave the row empty: that reads as "the button did nothing"
  if (!row.includes(true)) row[Math.floor(Math.random() * totalSteps)] = true;
  row.forEach((_, s) => fitThreshold(ti, s));
  updateRowCells(ti);
}

// ---- Click-and-drag painting ----
function setCell(cell: HTMLElement, on: boolean) {
  const ti = Number(cell.dataset.track);
  const s = Number(cell.dataset.step);
  pattern[ti][s] = on;
  fitThreshold(ti, s);
  cell.classList.toggle("on", on);
}

function cellAt(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y);
  return el instanceof HTMLElement && el.classList.contains("cell") ? el : null;
}

// What a drag writes: true = adding notes, false = erasing. null = not dragging.
let paintValue: boolean | null = null;

grid.addEventListener("pointerdown", (e) => {
  const cell = cellAt(e.clientX, e.clientY);
  if (!cell || e.button !== 0) return;
  e.preventDefault();
  paintValue = !cell.classList.contains("on");
  setCell(cell, paintValue);
});

// Listen on the whole window, using the pointer position rather than per-cell
// enter events: touch pointers stay captured by the first cell they touched.
window.addEventListener("pointermove", (e) => {
  if (paintValue === null) return;
  const cell = cellAt(e.clientX, e.clientY);
  if (cell && cell.classList.contains("on") !== paintValue) setCell(cell, paintValue);
});

const endPaint = () => (paintValue = null);
window.addEventListener("pointerup", endPaint);
window.addEventListener("pointercancel", endPaint);

// ---- Sequencer ----
function stepTicks() {
  return transport.PPQ / stepsPerGroup;
}

function buildSequence(startTick = 0) {
  // Each sequence keeps the pattern it was built for, so an outgoing sequence
  // finishing its bar never reads a pattern laid out for a different grid.
  const pat = pattern;
  const seq = new Tone.Sequence(
    (time, step) => {
      tracks.forEach((track, ti) => {
        if (pat[ti][step]) track.trigger(time);
      });
      // Sync the playhead highlight with the audio (only for the visible grid)
      Tone.getDraw().schedule(() => {
        if (pat !== pattern) return;
        clearPlayhead();
        stepCells[step]?.forEach((c) => c.classList.add("playing"));
        lastStep = step;
      }, time);
    },
    [...Array(totalSteps).keys()],
    `${stepTicks()}i`,
  );
  seq.start(`${startTick}i`);
  return seq;
}

function applySwingSubdivision() {
  // Swing pushes every other step late, so tie it to the current step length
  // (Tone's types only list note names like "16n", but any tick value works at runtime)
  transport.swingSubdivision = `${stepTicks()}i` as Tone.Unit.Subdivision;
}

let sequence = buildSequence();
applySwingSubdivision();

// ---- Steps per group ----
function setStepsPerGroup(n: number) {
  if (n === stepsPerGroup) return;
  const oldPerGroup = stepsPerGroup;
  stepsPerGroup = n;
  totalSteps = GROUPS * n;

  // Move each existing hit to the nearest step in the new grid
  pattern = pattern.map((row) => {
    const next = Array(totalSteps).fill(false);
    row.forEach((on, s) => {
      if (on) next[Math.round((s * n) / oldPerGroup) % totalSteps] = true;
    });
    return next;
  });
  fitAllThresholds();

  // If playing, switch over at the start of the next bar so it stays in time
  const playing = transport.state === "started";
  const old = sequence;
  let startTick = 0;
  if (playing) {
    const barTicks = GROUPS * transport.PPQ;
    startTick = (Math.floor(transport.ticks / barTicks) + 1) * barTicks;
    old.stop(`${startTick}i`);
    transport.scheduleOnce(() => old.dispose(), `${startTick + 1}i`);
  } else {
    old.dispose();
  }
  sequence = buildSequence(startTick);
  applySwingSubdivision();
  renderGrid();
}

renderGrid();

// ---- Controls ----
const playBtn = document.querySelector<HTMLButtonElement>("#play")!;
playBtn.addEventListener("click", async () => {
  await Tone.start();
  if (transport.state === "started") {
    transport.stop();
    playBtn.textContent = "Play";
    clearPlayhead();
  } else {
    transport.start();
    playBtn.textContent = "Stop";
  }
});

const bpm = document.querySelector<HTMLInputElement>("#bpm")!;
bpm.addEventListener("change", () => {
  const v = Math.min(240, Math.max(40, Number(bpm.value) || 110));
  bpm.value = String(v);
  transport.bpm.rampTo(v, 0.1);
});

const swing = document.querySelector<HTMLInputElement>("#swing")!;
swing.addEventListener("input", () => (transport.swing = Number(swing.value)));

const stepsInput = document.querySelector<HTMLInputElement>("#steps")!;
stepsInput.max = String(MAX_STEPS_PER_GROUP);
stepsInput.addEventListener("change", () => {
  const n = Math.min(MAX_STEPS_PER_GROUP, Math.max(1, Math.round(Number(stepsInput.value)) || 4));
  stepsInput.value = String(n);
  setStepsPerGroup(n);
});

const globalDensityInput = document.querySelector<HTMLInputElement>("#density")!;
globalDensityInput.addEventListener("input", () => {
  globalDensity = Number(globalDensityInput.value);
  globalDensityInput.title = `Density ${Math.round(globalDensity * 100)}%`;
  tracks.forEach((_, ti) => applyDensity(ti));
});

document.querySelector("#randomize-all")!.addEventListener("click", () => {
  tracks.forEach((_, ti) => randomizeTrack(ti));
});

// ---- Export ----
const barsInput = document.querySelector<HTMLInputElement>("#bars")!;

function snapshot(): Snapshot {
  const bars = Math.min(64, Math.max(1, Math.round(Number(barsInput.value)) || 1));
  barsInput.value = String(bars);
  return {
    tracks,
    pattern,
    groups: GROUPS,
    stepsPerGroup,
    bpm: transport.bpm.value,
    swing: transport.swing,
    bars,
  };
}

function fileName(ext: string) {
  return `drums-${Math.round(transport.bpm.value)}bpm-${GROUPS}x${stepsPerGroup}.${ext}`;
}

document.querySelector("#export-midi")!.addEventListener("click", () => {
  download(toMidi(snapshot()), fileName("mid"), "audio/midi");
});

const wavBtn = document.querySelector<HTMLButtonElement>("#export-wav")!;
wavBtn.addEventListener("click", async () => {
  wavBtn.disabled = true;
  wavBtn.textContent = "Rendering…";
  try {
    download(await toWav(snapshot()), fileName("wav"));
  } finally {
    wavBtn.disabled = false;
    wavBtn.textContent = "Export WAV";
  }
});

document.querySelector("#clear")!.addEventListener("click", () => {
  pattern.forEach((row) => row.fill(false));
  fitAllThresholds();
  document.querySelectorAll(".cell.on").forEach((c) => c.classList.remove("on"));
});

// Spacebar toggles play
document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
    e.preventDefault();
    playBtn.click();
  }
});
