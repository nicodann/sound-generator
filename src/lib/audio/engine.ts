import * as Tone from "tone";
import { createTracks, type Track } from "./drums";
import { GROUPS } from "../pattern";

/**
 * Owns the drum synths and the step clock. It runs outside React: it reads the
 * current pattern through `getRows` on every step, so React re-renders never
 * touch audio timing.
 *
 * Timing uses a Tone.Clock that ticks once per step (rate = steps per second),
 * not the Transport. The Transport counts in whole ticks per beat, so group sizes
 * that don't divide its resolution (7, 11, 13…) can't be scheduled on it; the
 * clock is exact for any group size and only does work once per step.
 */
export class DrumEngine {
  readonly tracks: Track[];
  private clock: Tone.Clock;
  private bpm = 110;
  private swing = 0;
  private stepsPerGroup: number;
  /** Position within the bar of the next step to play */
  private step = 0;
  /**
   * A group-size change waiting for the next bar line, with a copy of the
   * pattern as it was, so the current bar finishes exactly as it sounded.
   */
  private pending: { stepsPerGroup: number; rows: boolean[][] } | null = null;

  constructor(
    private getRows: () => boolean[][],
    stepsPerGroup: number,
    /** Called in sync with the audio for the playhead; null when stopped. */
    private onStep: (step: number | null) => void,
  ) {
    this.stepsPerGroup = stepsPerGroup;
    this.tracks = createTracks();
    // Note lengths like "8n" in the drum sounds follow the Transport tempo
    Tone.getTransport().bpm.value = this.bpm;
    this.clock = new Tone.Clock((time) => this.tick(time), this.stepsPerSecond());
  }

  get playing() {
    return this.clock.state === "started";
  }

  async togglePlay(): Promise<boolean> {
    await Tone.start(); // audio can only start after a user gesture
    if (this.playing) {
      this.clock.stop();
      // A switch that was waiting for the bar line can happen right away
      if (this.pending) this.applyGroupSize(this.pending.stepsPerGroup);
      this.pending = null;
      // Playhead updates already queued slightly ahead would re-light a cell after this
      Tone.getDraw().cancel(0);
      this.onStep(null);
    } else {
      this.step = 0;
      this.clock.start();
    }
    return this.playing;
  }

  setBpm(bpm: number) {
    this.bpm = bpm;
    Tone.getTransport().bpm.value = bpm;
    this.clock.frequency.rampTo(this.stepsPerSecond(), 0.1);
  }

  /** 0–0.5: how late every other step is pushed */
  setSwing(amount: number) {
    this.swing = amount;
  }

  /**
   * Switches to a new group size. Call it BEFORE the pattern changes: while
   * playing, the current bar finishes from a copy of the current pattern and
   * the new size starts on the next bar line, so the beat never stumbles.
   */
  setStepsPerGroup(n: number) {
    const target = this.pending?.stepsPerGroup ?? this.stepsPerGroup;
    if (n === target) return;
    if (this.playing) {
      this.pending = { stepsPerGroup: n, rows: this.pending?.rows ?? this.getRows() };
    } else {
      this.applyGroupSize(n);
    }
  }

  dispose() {
    this.clock.dispose();
    this.tracks.forEach((t) => t.dispose());
  }

  private stepsPerSecond() {
    return (this.bpm / 60) * this.stepsPerGroup;
  }

  private applyGroupSize(n: number, time?: number) {
    this.stepsPerGroup = n;
    if (time === undefined) this.clock.frequency.value = this.stepsPerSecond();
    else this.clock.frequency.setValueAtTime(this.stepsPerSecond(), time);
  }

  private tick(time: number) {
    // At the bar line, take on a pending group size; the next tick follows the new rate
    if (this.step === 0 && this.pending) {
      this.applyGroupSize(this.pending.stepsPerGroup, time);
      this.pending = null;
    }

    const step = this.step;
    const rows = this.pending?.rows ?? this.getRows();
    // Swing: odd steps land late by swing × 2/3 of a step (same as the exports)
    const stepDuration = 60 / this.bpm / this.stepsPerGroup;
    const at = step % 2 === 1 ? time + this.swing * (2 / 3) * stepDuration : time;

    this.tracks.forEach((track, ti) => {
      if (rows[ti]?.[step]) track.trigger(at);
    });
    // While finishing a bar at the old size, the grid already shows the new
    // layout, so the playhead would point at the wrong cells: hide it until then
    const shown = this.pending ? null : step;
    Tone.getDraw().schedule(() => this.onStep(shown), at);

    this.step = (step + 1) % (GROUPS * this.stepsPerGroup);
  }
}
