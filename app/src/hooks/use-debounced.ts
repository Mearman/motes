import { useEffect, useState } from "react";

/**
 * A value that follows another after it has stopped changing for a while.
 * @param value - The live value.
 * @param delayMs - How long it must be still, in milliseconds.
 * @returns The value as it was `delayMs` ago, or the live one once it has settled.
 */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);

  return settled;
}
