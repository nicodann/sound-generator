"use client";

import { useEffect, useRef, type CSSProperties, type Ref } from "react";
import type { DrumDef } from "@/lib/audio/drums";
import { countOn, totalSteps, type PatternState } from "@/lib/pattern";

interface Props {
  ref: Ref<HTMLDivElement>;
  drums: DrumDef[];
  pattern: PatternState;
  volumes: number[];
  mutes: boolean[];
  onCell: (ti: number, step: number, on: boolean) => void;
  onRowCount: (ti: number, count: number) => void;
  onRandomize: (ti: number) => void;
  onVolume: (ti: number, db: number) => void;
  onToggleMute: (ti: number) => void;
}

export function StepGrid({
  ref,
  drums,
  pattern,
  volumes,
  mutes,
  onCell,
  onRowCount,
  onRandomize,
  onVolume,
  onToggleMute,
}: Props) {
  const { stepsPerGroup, rows } = pattern;
  const total = totalSteps(pattern);

  // Shrink cells when there are many steps so the bar stays a sensible width
  const cellSize = Math.max(14, Math.min(32, Math.floor(640 / total)));
  // The first column of each group after the first is wider, for a gap between groups
  const columns = Array.from({ length: total }, (_, s) =>
    s > 0 && s % stepsPerGroup === 0 ? "calc(var(--cell-size) + 6px)" : "var(--cell-size)",
  ).join(" ");

  usePainting(rows, onCell);

  return (
    <section id="grid" ref={ref} style={{ "--cell-size": `${cellSize}px` } as CSSProperties}>
      {drums.map((drum, ti) => {
        const count = countOn(rows[ti]);
        return (
          <div className="row" key={drum.name}>
            <span className="label">{drum.name}</span>

            <div className="steps" style={{ gridTemplateColumns: columns }}>
              {rows[ti].map((on, s) => (
                <button
                  key={s}
                  type="button"
                  className={`cell${s % stepsPerGroup === 0 ? " beat" : ""}${on ? " on" : ""}`}
                  data-track={ti}
                  data-step={s}
                  aria-label={`${drum.name} group ${Math.floor(s / stepsPerGroup) + 1} step ${(s % stepsPerGroup) + 1}`}
                  aria-pressed={on}
                  // Mouse and touch are handled by usePainting; this covers keyboard (Enter/Space)
                  onClick={(e) => {
                    if (e.detail === 0) onCell(ti, s, !on);
                  }}
                />
              ))}
            </div>

            <button
              type="button"
              className="dice"
              title={`Randomize ${drum.name}`}
              aria-label={`Randomize ${drum.name}`}
              onClick={() => onRandomize(ti)}
            >
              ⚄
            </button>
            <label className="mini">
              dens
              <input
                type="range"
                className="density"
                min={0}
                max={total}
                step={1}
                value={count}
                title={`${count} / ${total} notes`}
                aria-label={`${drum.name} density`}
                onChange={(e) => onRowCount(ti, Number(e.target.value))}
              />
            </label>
            <label className="mini">
              vol
              <input
                type="range"
                className="vol"
                min={-40}
                max={6}
                step={1}
                value={volumes[ti]}
                title="Volume"
                onChange={(e) => onVolume(ti, Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              className={`mute${mutes[ti] ? " active" : ""}`}
              title="Mute"
              aria-pressed={mutes[ti]}
              onClick={() => onToggleMute(ti)}
            >
              M
            </button>
          </div>
        );
      })}
    </section>
  );
}

/**
 * Click-and-drag painting. Pressing an empty cell paints notes on as you drag;
 * pressing a filled cell erases. Works on the pointer position rather than
 * per-cell enter events, because touch pointers stay captured by the first cell.
 */
function usePainting(rows: boolean[][], onCell: Props["onCell"]) {
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onCellRef = useRef(onCell);
  onCellRef.current = onCell;

  useEffect(() => {
    // What a drag writes: true = adding notes, false = erasing. null = not dragging.
    let paintValue: boolean | null = null;

    const cellAt = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      return el instanceof HTMLElement && el.classList.contains("cell") && el.dataset.track
        ? { ti: Number(el.dataset.track), step: Number(el.dataset.step) }
        : null;
    };

    const down = (e: PointerEvent) => {
      const hit = cellAt(e.clientX, e.clientY);
      if (!hit || e.button !== 0) return;
      e.preventDefault();
      paintValue = !rowsRef.current[hit.ti][hit.step];
      onCellRef.current(hit.ti, hit.step, paintValue);
    };
    const move = (e: PointerEvent) => {
      if (paintValue === null) return;
      const hit = cellAt(e.clientX, e.clientY);
      if (hit && rowsRef.current[hit.ti][hit.step] !== paintValue) {
        onCellRef.current(hit.ti, hit.step, paintValue);
      }
    };
    const up = () => (paintValue = null);

    window.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
}
