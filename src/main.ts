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
  densitySliders = [];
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
    density.step = "1";
    density.className = "density";
    density.setAttribute("aria-label", `${track.name} density`);
    density.addEventListener("input", () => {
      setRowCount(ti, Number(density.value));
      syncDensitySliders();
    });
    densitySliders[ti] = density;

    row.append(dice, mini("dens", density), mini("vol", vol), mute);
    grid.append(row);
  });
  syncDensitySliders();
}

/** Wraps a slider with a small caption so the two sliders in each row are told apart. */
function mini(caption: string, input: HTMLInputElement) {
  const label = document.createElement("label");
  label.className = "mini";
  label.append(caption, input);
  return label;
}

// ---- Density & randomize ----
// A row's density slider IS its note count: 0 = no notes, max = every step on.
//
// Each row keeps its steps in a ranked order with every "on" step ahead of every
// "off" step. Setting the slider to k turns on exactly the first k steps, so
// dragging up adds notes, dragging down removes them, and the same notes come
// back each time. Painting a note keeps this true by moving it to the boundary.
let order: number[][] = [];

/** How likely a step is to get a hit, by drum: the first step of each group vs the rest. */
function weight(ti: number, s: number) {
  const { beat, offbeat } = tracks[ti].density;
  return s % stepsPerGroup === 0 ? beat : offbeat;
}

/**
 * Builds a row's order from its current pattern. Within the "on" and "off"
 * groups, steps are shuffled with a bias toward each drum's likely steps, so
 * raising density adds e.g. kicks on group starts first and lowering it
 * removes the unlikely ones first.
 */
function buildOrder(ti: number) {
  // Weighted shuffle: lower key = more likely, so it sorts earlier
  const key = pattern[ti].map((_, s) => -Math.log(1 - Math.random()) / Math.max(weight(ti, s), 1e-6));
  const byKey = (a: number, b: number) => key[a] - key[b];
  const steps = [...pattern[ti].keys()];
  order[ti] = [
    ...steps.filter((s) => pattern[ti][s]).sort(byKey),
    ...steps.filter((s) => !pattern[ti][s]).sort(byKey),
  ];
}

function buildAllOrders() {
  order = [];
  tracks.forEach((_, ti) => buildOrder(ti));
}
buildAllOrders();

const countOn = (ti: number) => pattern[ti].filter(Boolean).length;

function updateRowCells(ti: number) {
  grid.children[ti]
    ?.querySelectorAll<HTMLElement>(".cell")
    .forEach((c, s) => c.classList.toggle("on", pattern[ti][s]));
}

/** Turns on exactly the first `count` steps of the row's order. */
function setRowCount(ti: number, count: number) {
  pattern[ti].fill(false);
  order[ti].slice(0, count).forEach((s) => (pattern[ti][s] = true));
  updateRowCells(ti);
}

// Slider elements, refreshed by renderGrid
let densitySliders: HTMLInputElement[] = [];
const globalDensityInput = document.querySelector<HTMLInputElement>("#density")!;
let draggingGlobal = false;

/** Moves every density slider to match the notes actually in the grid. */
function syncDensitySliders() {
  let on = 0;
  densitySliders.forEach((slider, ti) => {
    const n = countOn(ti);
    on += n;
    slider.max = String(totalSteps);
    slider.value = String(n);
    slider.title = `${n} / ${totalSteps} notes`;
  });
  const cells = tracks.length * totalSteps;
  globalDensityInput.max = String(cells);
  globalDensityInput.title = `${on} / ${cells} notes`;
  if (!draggingGlobal) globalDensityInput.value = String(on);
}

// Range of the random density each roll picks, relative to the drum's built-in chances
const ROLL_DENSITY_MIN = 0.25;
const ROLL_DENSITY_MAX = 2;

/** Rolls a new row at a random density of its own, biased by the drum's character. */
function randomizeTrack(ti: number) {
  const scale = ROLL_DENSITY_MIN + Math.random() * (ROLL_DENSITY_MAX - ROLL_DENSITY_MIN);
  const row = pattern[ti];
  row.forEach((_, s) => (row[s] = Math.random() < weight(ti, s) * scale));
  // Never leave the row empty: that reads as "the button did nothing"
  if (!row.includes(true)) row[Math.floor(Math.random() * totalSteps)] = true;
  buildOrder(ti);
  updateRowCells(ti);
  syncDensitySliders();
}

// ---- Click-and-drag painting ----
function setCell(cell: HTMLElement, on: boolean) {
  const ti = Number(cell.dataset.track);
  const s = Number(cell.dataset.step);
  pattern[ti][s] = on;
  cell.classList.toggle("on", on);
  // Move the step to the on/off boundary: a note just added is the first to go
  // when density drops, and a note just erased is the first to come back.
  const list = order[ti];
  list.splice(list.indexOf(s), 1);
  const n = countOn(ti);
  list.splice(on ? n - 1 : n, 0, s);
  syncDensitySliders();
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
  buildAllOrders();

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

// The global slider scales every row together, keeping their relative busyness:
// rows fill toward full as it rises and thin toward empty as it falls.
// Row counts are taken when a drag starts so rounding doesn't drift mid-drag.
let globalStart: { fractions: number[]; g0: number } | null = null;

globalDensityInput.addEventListener("input", () => {
  if (!globalStart) {
    const fractions = tracks.map((_, ti) => countOn(ti) / totalSteps);
    globalStart = { fractions, g0: fractions.reduce((a, b) => a + b, 0) / tracks.length };
  }
  draggingGlobal = true;
  const { fractions, g0 } = globalStart;
  const g1 = Number(globalDensityInput.value) / Number(globalDensityInput.max);
  fractions.forEach((f, ti) => {
    const next =
      g1 >= g0
        ? g0 < 1 ? f + ((1 - f) * (g1 - g0)) / (1 - g0) : 1
        : g0 > 0 ? (f * g1) / g0 : 0;
    setRowCount(ti, Math.round(next * totalSteps));
  });
  syncDensitySliders();
});

globalDensityInput.addEventListener("change", () => {
  globalStart = null;
  draggingGlobal = false;
  syncDensitySliders(); // snap the thumb to the real note count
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
  buildAllOrders();
  document.querySelectorAll(".cell.on").forEach((c) => c.classList.remove("on"));
  syncDensitySliders();
});

// Spacebar toggles play — anywhere except while typing in a text/number box
// (sliders keep focus after a drag, so they must not swallow it)
document.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || e.repeat) return;
  const t = e.target;
  if (t instanceof HTMLInputElement && t.type !== "range") return;
  e.preventDefault();
  playBtn.click();
});
