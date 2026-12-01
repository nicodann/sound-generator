import * as Tone from "tone";
import { createTracks, type Track } from "./drums";
import { GROUPS } from "../pattern";

/**
 * Owns the Tone.js transport, drum synths and step sequencer. It runs outside
 * React: it reads the current pattern through `getRows` on every step, so
 * React re-renders never touch audio timing.
 */
export class DrumEngine {
  readonly tracks: Track[];
  readonly transport = Tone.getTransport();
  private sequence: Tone.Sequence<number>;
  private stepsPerGroup: number;

  constructor(
    private getRows: () => boolean[][],
    stepsPerGroup: number,
    /** Called in sync with the audio for the playhead; null when stopped. */
    private onStep: (step: number | null) => void,
  ) {
    // Ticks per beat. 27720 = lcm(1..12), so every group size from 1 to 12
    // divides a beat into a whole number of ticks and timing stays exact.
    this.transport.PPQ = 27720;
    this.transport.bpm.value = 110;
    this.tracks = createTracks();
    this.stepsPerGroup = stepsPerGroup;
    this.sequence = this.buildSequence(0);
    this.applySwingSubdivision();
  }

  get playing() {
    return this.transport.state === "started";
  }

  async togglePlay(): Promise<boolean> {
    await Tone.start(); // audio can only start after a user gesture
    if (this.playing) {
      this.transport.stop();
      this.onStep(null);
    } else {
      this.transport.start();
    }
    return this.playing;
  }

  setBpm(bpm: number) {
    this.transport.bpm.rampTo(bpm, 0.1);
  }

  setSwing(amount: number) {
    this.transport.swing = amount;
  }

  /**
   * Switches the sequencer to a new group size. Call it BEFORE the pattern
   * changes: the outgoing sequence keeps a copy of the current rows, so if it is
   * playing it can finish its bar in time before the new one takes over.
   */
  setStepsPerGroup(n: number) {
    if (n === this.stepsPerGroup) return;
    const frozenRows = this.getRows();
    const old = this.sequence;
    this.stepsPerGroup = n;

    let startTick = 0;
    if (this.playing) {
      const barTicks = GROUPS * this.transport.PPQ;
      startTick = (Math.floor(this.transport.ticks / barTicks) + 1) * barTicks;
      old.stop(`${startTick}i`);
      // The old sequence plays its last bar from the frozen copy
      old.callback = this.stepCallback(() => frozenRows, false);
      this.transport.scheduleOnce(() => old.dispose(), `${startTick + 1}i`);
    } else {
      old.dispose();
    }
    this.sequence = this.buildSequence(startTick);
    this.applySwingSubdivision();
  }

  dispose() {
    this.transport.stop();
    this.transport.cancel();
    this.sequence.dispose();
    this.tracks.forEach((t) => t.dispose());
  }

  private stepTicks() {
    return this.transport.PPQ / this.stepsPerGroup;
  }

  private stepCallback(rows: () => boolean[][], drawPlayhead: boolean) {
    return (time: number, step: number) => {
      const current = rows();
      this.tracks.forEach((track, ti) => {
        if (current[ti]?.[step]) track.trigger(time);
      });
      if (drawPlayhead) Tone.getDraw().schedule(() => this.onStep(step), time);
    };
  }

  private buildSequence(startTick: number) {
    const total = GROUPS * this.stepsPerGroup;
    const seq = new Tone.Sequence(
      this.stepCallback(this.getRows, true),
      [...Array(total).keys()],
      `${this.stepTicks()}i`,
    );
    seq.start(`${startTick}i`);
    return seq;
  }

  private applySwingSubdivision() {
    // Swing pushes every other step late, so tie it to the current step length.
    // (Tone's types only list note names like "16n", but any tick value works.)
    this.transport.swingSubdivision = `${this.stepTicks()}i` as Tone.Unit.Subdivision;
  }
}
