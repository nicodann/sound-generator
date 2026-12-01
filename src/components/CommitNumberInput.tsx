"use client";

import { useEffect, useRef } from "react";

interface Props {
  min: number;
  max: number;
  value: number;
  /** Used when the box is left empty or holds something that isn't a number */
  fallback: number;
  onCommit: (value: number) => void;
}

/**
 * A number box that only reports a value when it's committed (Enter, leaving
 * the box, or the spinner arrows), not on every keystroke. Typing "12" would
 * otherwise apply "1" first — which, for steps per group, would scramble the
 * pattern on the way through.
 */
export function CommitNumberInput({ min, max, value, fallback, onCommit }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  // Show outside changes (and the clamped value after a commit)
  useEffect(() => {
    if (ref.current) ref.current.value = String(value);
  }, [value]);

  // The native "change" event fires on commit only; React's onChange fires per keystroke
  useEffect(() => {
    const input = ref.current!;
    const onChange = () => {
      const n = Math.min(max, Math.max(min, Math.round(Number(input.value)) || fallback));
      input.value = String(n);
      onCommitRef.current(n);
    };
    input.addEventListener("change", onChange);
    return () => input.removeEventListener("change", onChange);
  }, [min, max, fallback]);

  return <input ref={ref} type="number" min={min} max={max} defaultValue={value} />;
}
