import * as Tone from "tone";
import { createTracks, type Track } from "./drums";

export interface Snapshot {
  tracks: Track[];
  pattern: boolean[][];
  groups: number;
  stepsPerGroup: number;
  bpm: number;
  swing: number;
  bars: number;
}

/** Swing delays every odd step, matching Tone's transport: swing × 2/3 of a step. */
function swingOffset(step: number, swing: number) {
  return step % 2 === 1 ? (swing * 2) / 3 : 0;
}

/** Every hit as [trackIndex, startInSteps], repeated for each bar, muted tracks skipped. */
function hits(s: Snapshot): [number, number][] {
  const total = s.groups * s.stepsPerGroup;
  const out: [number, number][] = [];
  for (let bar = 0; bar < s.bars; bar++) {
    s.pattern.forEach((row, ti) => {
      if (s.tracks[ti].channel.mute) return;
      row.forEach((on, step) => {
        if (on) out.push([ti, bar * total + step + swingOffset(step, s.swing)]);
      });
    });
  }
  return out;
}

// ---------------------------------------------------------------- MIDI

const PPQ = 960; // Logic's native resolution

function varLen(n: number): number[] {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}

function u32(n: number) {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** A Standard MIDI File (format 0) of the pattern on channel 10, the GM drum channel. */
export function toMidi(s: Snapshot): Uint8Array {
  const ticksPerStep = PPQ / s.stepsPerGroup;
  const noteLen = Math.max(1, Math.round(ticksPerStep / 2));
  const events: { tick: number; bytes: number[] }[] = [];

  for (const [ti, at] of hits(s)) {
    const tick = Math.round(at * ticksPerStep);
    const note = s.tracks[ti].midiNote;
    events.push({ tick, bytes: [0x99, note, 100] }); // note on, ch 10
    events.push({ tick: tick + noteLen, bytes: [0x89, note, 0] }); // note off
  }
  // Note-offs before note-ons at the same tick, so repeated hits don't cut each other
  events.sort((a, b) => a.tick - b.tick || a.bytes[0] - b.bytes[0]);

  const usPerBeat = Math.round(60_000_000 / s.bpm);
  const name = [..."Drum Machine"].map((c) => c.charCodeAt(0));
  const data: number[] = [
    0x00, 0xff, 0x03, name.length, ...name, // track name
    0x00, 0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff, // tempo
    0x00, 0xff, 0x58, 0x04, s.groups, 2, 24, 8, // time signature: groups/4
  ];
  let last = 0;
  for (const e of events) {
    data.push(...varLen(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  // End of track at the end of the last bar
  const end = s.bars * s.groups * PPQ;
  data.push(...varLen(Math.max(0, end - last)), 0xff, 0x2f, 0x00);

  return new Uint8Array([
    ...[0x4d, 0x54, 0x68, 0x64], ...u32(6), 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff, // MThd
    ...[0x4d, 0x54, 0x72, 0x6b], ...u32(data.length), ...data, // MTrk
  ]);
}

// ---------------------------------------------------------------- WAV

/** Renders the pattern offline with the same synths and mixer settings as the live page. */
export async function toWav(s: Snapshot): Promise<Blob> {
  const stepSec = 60 / s.bpm / s.stepsPerGroup;
  const length = s.bars * s.groups * s.stepsPerGroup * stepSec;
  const tail = 1.5; // let the last hits ring out

  const buffer = await Tone.Offline(({ transport }) => {
    transport.bpm.value = s.bpm; // note lengths like "8n" follow this tempo
    const tracks = createTracks();
    tracks.forEach((t, i) => (t.channel.volume.value = s.tracks[i].channel.volume.value));
    for (const [ti, at] of hits(s)) tracks[ti].trigger(at * stepSec);
  }, length + tail, 2, 44100);

  return encodeWav(buffer.get()!);
}

function encodeWav(audio: AudioBuffer): Blob {
  const channels = audio.numberOfChannels;
  const frames = audio.length;
  const view = new DataView(new ArrayBuffer(44 + frames * channels * 2));
  const str = (o: number, t: string) => [...t].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));

  str(0, "RIFF");
  view.setUint32(4, 36 + frames * channels * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  str(36, "data");
  view.setUint32(40, frames * channels * 2, true);

  const data = Array.from({ length: channels }, (_, c) => audio.getChannelData(c));
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([view], { type: "audio/wav" });
}

// ---------------------------------------------------------------- download

export function download(data: Blob | Uint8Array, filename: string, type = "application/octet-stream") {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
