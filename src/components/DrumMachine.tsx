"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { DRUMS } from "@/lib/audio/drums";
import { DrumEngine } from "@/lib/audio/engine";
import { download, toMidi, toWav, type Snapshot } from "@/lib/audio/export";
import {
  GROUPS,
  MAX_STEPS_PER_GROUP,
  clearAll,
  countOn,
  initialPattern,
  randomizeRow,
  resize,
  rowFractions,
  scaleAll,
  setCell,
  setRowCount,
  totalSteps,
  type PatternState,
} from "@/lib/pattern";
import { CommitNumberInput } from "./CommitNumberInput";
import { StepGrid } from "./StepGrid";

const densities = DRUMS.map((d) => d.density);

type Action =
  | { type: "cell"; ti: number; step: number; on: boolean }
  | { type: "rowCount"; ti: number; count: number }
  | { type: "randomize"; ti: number }
  | { type: "randomizeAll" }
  | { type: "resize"; stepsPerGroup: number }
  | { type: "clear" }
  | { type: "scaleAll"; fractions: number[]; target: number };

function reducer(state: PatternState, a: Action): PatternState {
  switch (a.type) {
    case "cell":
      return setCell(state, a.ti, a.step, a.on);
    case "rowCount":
      return setRowCount(state, a.ti, a.count);
    case "randomize":
      return randomizeRow(state, a.ti, densities[a.ti]);
    case "randomizeAll":
      return densities.reduce((s, d, ti) => randomizeRow(s, ti, d), state);
    case "resize":
      return resize(state, a.stepsPerGroup, densities);
    case "clear":
      return clearAll(state, densities);
    case "scaleAll":
      return scaleAll(state, a.fractions, a.target);
  }
}

export function DrumMachine() {
  const [pattern, dispatch] = useReducer(reducer, DRUMS, initialPattern);
  const [volumes, setVolumes] = useState(() => DRUMS.map((d) => d.volume));
  const [mutes, setMutes] = useState(() => DRUMS.map(() => false));
  const [bpm, setBpm] = useState(110);
  const [swing, setSwing] = useState(0);
  const [bars, setBars] = useState(4);
  const [playing, setPlaying] = useState(false);
  const [rendering, setRendering] = useState(false);
  // While dragging the global density slider: row shares when the drag began
  const [globalDrag, setGlobalDrag] = useState<{ fractions: number[]; value: number } | null>(null);

  const engineRef = useRef<DrumEngine | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  // The sequencer reads the latest pattern through this ref on every step
  const rowsRef = useRef(pattern.rows);
  rowsRef.current = pattern.rows;

  // Playhead: toggled straight on the cells, outside React, so the grid doesn't
  // re-render up to 48 times a bar
  const showPlayhead = useCallback((step: number | null) => {
    const grid = gridRef.current;
    if (!grid) return;
    grid.querySelectorAll("[data-playing]").forEach((c) => c.removeAttribute("data-playing"));
    if (step !== null) {
      grid.querySelectorAll(`[data-step="${step}"]`).forEach((c) => c.setAttribute("data-playing", ""));
    }
  }, []);

  // ---- Audio engine: created once, lives outside React's render cycle ----
  useEffect(() => {
    const engine = new DrumEngine(() => rowsRef.current, pattern.stepsPerGroup, showPlayhead);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
      setPlaying(false);
    };
    // Created once; later changes are pushed in by the effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.tracks.forEach((t, i) => (t.channel.volume.value = volumes[i]));
  }, [volumes]);
  useEffect(() => {
    engineRef.current?.tracks.forEach((t, i) => (t.channel.mute = mutes[i]));
  }, [mutes]);
  useEffect(() => engineRef.current?.setBpm(bpm), [bpm]);
  useEffect(() => engineRef.current?.setSwing(swing), [swing]);

  const togglePlay = useCallback(async () => {
    const engine = engineRef.current;
    if (engine) setPlaying(await engine.togglePlay());
  }, []);

  // Spacebar toggles play — anywhere except while typing in a text/number box
  // (sliders keep focus after a drag, so they must not swallow it)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const t = e.target;
      if (t instanceof HTMLInputElement && t.type !== "range") return;
      e.preventDefault();
      void togglePlay();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay]);

  function changeStepsPerGroup(n: number) {
    // The engine must switch first: it keeps a copy of the current pattern so a
    // playing bar can finish in time
    engineRef.current?.setStepsPerGroup(n);
    dispatch({ type: "resize", stepsPerGroup: n });
  }

  // ---- Global density ----
  const total = totalSteps(pattern);
  const cells = DRUMS.length * total;
  const notesOn = pattern.rows.reduce((n, row) => n + countOn(row), 0);

  function onGlobalDensity(value: number) {
    const fractions = globalDrag?.fractions ?? rowFractions(pattern);
    setGlobalDrag({ fractions, value });
    dispatch({ type: "scaleAll", fractions, target: value / cells });
  }
  // Snap the thumb back to the real note count when the drag ends
  const endGlobalDrag = () => setGlobalDrag(null);

  // ---- Export ----
  function snapshot(): Snapshot | null {
    const engine = engineRef.current;
    if (!engine) return null;
    return {
      tracks: engine.tracks,
      pattern: pattern.rows,
      groups: GROUPS,
      stepsPerGroup: pattern.stepsPerGroup,
      bpm,
      swing,
      bars,
    };
  }
  const fileName = (ext: string) => `drums-${bpm}bpm-${GROUPS}x${pattern.stepsPerGroup}.${ext}`;

  function exportMidi() {
    const s = snapshot();
    if (s) download(toMidi(s), fileName("mid"), "audio/midi");
  }

  async function exportWav() {
    const s = snapshot();
    if (!s) return;
    setRendering(true);
    try {
      download(await toWav(s), fileName("wav"));
    } finally {
      setRendering(false);
    }
  }

  return (
    <main id="app">
      <header>
        <h1>Drum Machine</h1>
        <div className="controls">
          <button id="play" type="button" onClick={togglePlay}>
            {playing ? "Stop" : "Play"}
          </button>
          <label>
            BPM <CommitNumberInput min={40} max={240} value={bpm} fallback={110} onCommit={setBpm} />
          </label>
          <label>
            Steps / group{" "}
            <CommitNumberInput
              min={1}
              max={MAX_STEPS_PER_GROUP}
              value={pattern.stepsPerGroup}
              fallback={4}
              onCommit={changeStepsPerGroup}
            />
          </label>
          <label>
            Swing{" "}
            <input
              type="range"
              min={0}
              max={0.5}
              step={0.01}
              value={swing}
              onChange={(e) => setSwing(Number(e.target.value))}
            />
          </label>
          <button id="clear" type="button" onClick={() => dispatch({ type: "clear" })}>
            Clear
          </button>
        </div>
        <div className="controls random">
          <button id="randomize-all" type="button" onClick={() => dispatch({ type: "randomizeAll" })}>
            ⚄ Randomize all
          </button>
          <label>
            Density{" "}
            <input
              type="range"
              min={0}
              max={cells}
              step={1}
              value={globalDrag?.value ?? notesOn}
              title={`${notesOn} / ${cells} notes`}
              onChange={(e) => onGlobalDensity(Number(e.target.value))}
              onPointerUp={endGlobalDrag}
              onKeyUp={endGlobalDrag}
              onBlur={endGlobalDrag}
            />
          </label>
        </div>
        <div className="controls export">
          <label>
            Bars <CommitNumberInput min={1} max={64} value={bars} fallback={1} onCommit={setBars} />
          </label>
          <button id="export-midi" type="button" onClick={exportMidi}>
            Export MIDI
          </button>
          <button id="export-wav" type="button" onClick={exportWav} disabled={rendering}>
            {rendering ? "Rendering…" : "Export WAV"}
          </button>
        </div>
      </header>

      <StepGrid
        ref={gridRef}
        drums={DRUMS}
        pattern={pattern}
        volumes={volumes}
        mutes={mutes}
        onCell={(ti, step, on) => dispatch({ type: "cell", ti, step, on })}
        onRowCount={(ti, count) => dispatch({ type: "rowCount", ti, count })}
        onRandomize={(ti) => dispatch({ type: "randomize", ti })}
        onVolume={(ti, v) => setVolumes((vs) => vs.map((x, i) => (i === ti ? v : x)))}
        onToggleMute={(ti) => setMutes((ms) => ms.map((x, i) => (i === ti ? !x : x)))}
      />
    </main>
  );
}
