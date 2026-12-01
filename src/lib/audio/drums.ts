import * as Tone from "tone";

/** A drum's description: everything the UI and pattern logic need, no audio. */
export interface DrumDef {
  name: string;
  /** General MIDI drum note, used for MIDI export (Logic drum kits follow this map) */
  midiNote: number;
  /**
   * Chance (0–1) of a hit when randomizing: `beat` for the first step of each
   * group, `offbeat` for the rest. Shapes each drum's character.
   */
  density: { beat: number; offbeat: number };
  /** Starting channel volume in dB */
  volume: number;
  /**
   * Builds the drum's synth(s) into `out` and returns how to play it plus every
   * node it made (so they can be disposed).
   */
  build: (out: Tone.ToneAudioNode) => { trigger: (time: number) => void; nodes: Tone.ToneAudioNode[] };
}

/** A drum with live audio: the definition plus its mixer channel. */
export interface Track extends DrumDef {
  channel: Tone.Channel;
  trigger: (time: number) => void;
  dispose: () => void;
}

const metal = { harmonicity: 5.1, modulationIndex: 32, resonance: 4000, octaves: 1.5 };

export const DRUMS: DrumDef[] = [
  {
    name: "Kick",
    midiNote: 36,
    density: { beat: 0.7, offbeat: 0.15 },
    volume: 0,
    build: (out) => {
      const kick = new Tone.MembraneSynth({
        pitchDecay: 0.05,
        octaves: 6,
        envelope: { attack: 0.001, decay: 0.4, sustain: 0 },
      }).connect(out);
      return { trigger: (t) => kick.triggerAttackRelease("C1", "8n", t), nodes: [kick] };
    },
  },
  {
    name: "Snare",
    midiNote: 38,
    density: { beat: 0.4, offbeat: 0.12 },
    volume: -6,
    build: (out) => {
      const filter = new Tone.Filter(1800, "highpass").connect(out);
      const noise = new Tone.NoiseSynth({
        noise: { type: "white" },
        envelope: { attack: 0.001, decay: 0.18, sustain: 0 },
      }).connect(filter);
      const body = new Tone.MembraneSynth({
        pitchDecay: 0.01,
        octaves: 2,
        envelope: { attack: 0.001, decay: 0.1, sustain: 0 },
        volume: -8,
      }).connect(out);
      return {
        trigger: (t) => {
          noise.triggerAttackRelease("16n", t);
          body.triggerAttackRelease("G2", "16n", t);
        },
        nodes: [filter, noise, body],
      };
    },
  },
  {
    name: "Clap",
    midiNote: 39,
    density: { beat: 0.25, offbeat: 0.1 },
    volume: -8,
    build: (out) => {
      const filter = new Tone.Filter(1200, "bandpass").connect(out);
      const clap = new Tone.NoiseSynth({
        noise: { type: "pink" },
        envelope: { attack: 0.005, decay: 0.12, sustain: 0 },
      }).connect(filter);
      return { trigger: (t) => clap.triggerAttackRelease("16n", t), nodes: [filter, clap] };
    },
  },
  {
    name: "Hi-hat",
    midiNote: 42,
    density: { beat: 0.85, offbeat: 0.5 },
    volume: -18,
    build: (out) => {
      const hat = new Tone.MetalSynth({
        envelope: { attack: 0.001, decay: 0.05, release: 0.01 },
        ...metal,
      }).connect(out);
      return { trigger: (t) => hat.triggerAttackRelease("C6", "32n", t), nodes: [hat] };
    },
  },
  {
    name: "Open hat",
    midiNote: 46,
    density: { beat: 0.15, offbeat: 0.1 },
    volume: -20,
    build: (out) => {
      const hat = new Tone.MetalSynth({
        envelope: { attack: 0.001, decay: 0.35, release: 0.1 },
        ...metal,
      }).connect(out);
      return { trigger: (t) => hat.triggerAttackRelease("C6", "8n", t), nodes: [hat] };
    },
  },
  {
    name: "Tom",
    midiNote: 45,
    density: { beat: 0.1, offbeat: 0.12 },
    volume: -4,
    build: (out) => {
      const tom = new Tone.MembraneSynth({
        pitchDecay: 0.08,
        octaves: 3,
        envelope: { attack: 0.001, decay: 0.3, sustain: 0 },
      }).connect(out);
      return { trigger: (t) => tom.triggerAttackRelease("G1", "8n", t), nodes: [tom] };
    },
  },
];

/** Builds live audio for every drum, each through its own mixer channel. */
export function createTracks(): Track[] {
  return DRUMS.map((def) => {
    const channel = new Tone.Channel({ volume: def.volume }).toDestination();
    const { trigger, nodes } = def.build(channel);
    return {
      ...def,
      channel,
      trigger,
      dispose: () => [...nodes, channel].forEach((n) => n.dispose()),
    };
  });
}
