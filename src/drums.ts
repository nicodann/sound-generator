import * as Tone from "tone";

export interface Track {
  name: string;
  /** General MIDI drum note, used for MIDI export (Logic drum kits follow this map) */
  midiNote: number;
  /**
   * Chance (0–1) of a hit when randomizing: `beat` for the first step of each
   * group, `offbeat` for the rest. Shapes each drum's character.
   */
  density: { beat: number; offbeat: number };
  channel: Tone.Channel;
  trigger: (time: number) => void;
}

function channel(volume: number): Tone.Channel {
  return new Tone.Channel({ volume }).toDestination();
}

export function createTracks(): Track[] {
  const kickCh = channel(0);
  const kick = new Tone.MembraneSynth({
    pitchDecay: 0.05,
    octaves: 6,
    envelope: { attack: 0.001, decay: 0.4, sustain: 0 },
  }).connect(kickCh);

  const snareCh = channel(-6);
  const snareNoise = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 0.18, sustain: 0 },
  }).connect(new Tone.Filter(1800, "highpass").connect(snareCh));
  const snareBody = new Tone.MembraneSynth({
    pitchDecay: 0.01,
    octaves: 2,
    envelope: { attack: 0.001, decay: 0.1, sustain: 0 },
    volume: -8,
  }).connect(snareCh);

  const clapCh = channel(-8);
  const clap = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.005, decay: 0.12, sustain: 0 },
  }).connect(new Tone.Filter(1200, "bandpass").connect(clapCh));

  const hatCh = channel(-18);
  const hat = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.05, release: 0.01 },
    harmonicity: 5.1,
    modulationIndex: 32,
    resonance: 4000,
    octaves: 1.5,
  }).connect(hatCh);

  const openHatCh = channel(-20);
  const openHat = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.35, release: 0.1 },
    harmonicity: 5.1,
    modulationIndex: 32,
    resonance: 4000,
    octaves: 1.5,
  }).connect(openHatCh);

  const tomCh = channel(-4);
  const tom = new Tone.MembraneSynth({
    pitchDecay: 0.08,
    octaves: 3,
    envelope: { attack: 0.001, decay: 0.3, sustain: 0 },
  }).connect(tomCh);

  return [
    { name: "Kick", density: { beat: 0.7, offbeat: 0.15 }, midiNote: 36, channel: kickCh, trigger: (t) => kick.triggerAttackRelease("C1", "8n", t) },
    {
      name: "Snare", density: { beat: 0.4, offbeat: 0.12 }, midiNote: 38,
      channel: snareCh,
      trigger: (t) => {
        snareNoise.triggerAttackRelease("16n", t);
        snareBody.triggerAttackRelease("G2", "16n", t);
      },
    },
    { name: "Clap", density: { beat: 0.25, offbeat: 0.1 }, midiNote: 39, channel: clapCh, trigger: (t) => clap.triggerAttackRelease("16n", t) },
    { name: "Hi-hat", density: { beat: 0.85, offbeat: 0.5 }, midiNote: 42, channel: hatCh, trigger: (t) => hat.triggerAttackRelease("C6", "32n", t) },
    { name: "Open hat", density: { beat: 0.15, offbeat: 0.1 }, midiNote: 46, channel: openHatCh, trigger: (t) => openHat.triggerAttackRelease("C6", "8n", t) },
    { name: "Tom", density: { beat: 0.1, offbeat: 0.12 }, midiNote: 45, channel: tomCh, trigger: (t) => tom.triggerAttackRelease("G1", "8n", t) },
  ];
}
