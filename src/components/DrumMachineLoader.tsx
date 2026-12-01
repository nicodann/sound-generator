"use client";

import dynamic from "next/dynamic";

/**
 * The drum machine only runs in the browser: Tone.js needs the Web Audio API,
 * which doesn't exist while Next renders pages on the server.
 */
export const DrumMachineLoader = dynamic(
  () => import("./DrumMachine").then((m) => m.DrumMachine),
  { ssr: false, loading: () => <main id="app" className="loading">Loading…</main> },
);
