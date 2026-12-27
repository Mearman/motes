import { notifications } from "@mantine/notifications";
import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { offeredText } from "./offered-text.tsx";

/** How serious an entry of the output log is. */
export type OutputLevel = "info" | "success" | "problem";

/** One entry of the output log. */
export interface OutputEntry {
  /** A number unique to the entry within the session. */
  readonly id: number;
  /** When it was logged. */
  readonly at: Date;
  readonly level: OutputLevel;
  readonly message: string;
}

/** The most entries the log keeps; older ones are dropped first. */
const LIMIT = 200;

let entries: readonly OutputEntry[] = [];
let next = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Adds an entry to the output log, which the bottom panel shows.
 * @param level - How serious it is.
 * @param message - What happened.
 */
export function log(level: OutputLevel, message: string): void {
  next += 1;
  entries = [...entries, { at: new Date(), id: next, level, message }].slice(-LIMIT);
  for (const listener of listeners) {
    listener();
  }
}

/** The colour of a toast by level, from the theme's palette. */
const TOAST_COLOURS: Readonly<Record<OutputLevel, string>> = {
  info: "blue",
  problem: "red",
  success: "moss",
};

/** How long a toast stays once neither the pointer nor keyboard focus is on it, in milliseconds. */
const TOAST_MS = 4000;

/**
 * Tells the user something in a toast that closes itself, and keeps it in the output log.
 * The toast stays while the pointer is on it, which Mantine holds open, and while it holds keyboard focus, which Mantine does not (WCAG 2.2 SC 2.2.1 Timing Adjustable): focus ends the countdown and leaving it starts the countdown again.
 * @param level - How serious it is.
 * @param message - What happened.
 * @param offered - Text the message offers to be selected and copied, shown under it; the toast then stays until it is dismissed.
 */
export function announce(level: OutputLevel, message: string, offered?: string): void {
  log(level, message);
  const shown: ReactNode = offered === undefined ? message : offeredText(message, offered);
  const autoClose = offered === undefined ? TOAST_MS : false;
  const id = notifications.show({
    autoClose,
    color: TOAST_COLOURS[level],
    message: shown,
    onBlurCapture: () => {
      notifications.update({ autoClose, id, message: shown });
    },
    onFocusCapture: () => {
      notifications.update({ autoClose: false, id, message: shown });
    },
  });
}

/**
 * Empties the output log.
 */
export function clearLog(): void {
  entries = [];
  for (const listener of listeners) {
    listener();
  }
}

/**
 * The output log, re-rendering the caller as entries are added.
 * @returns The entries, oldest first.
 */
export function useOutputLog(): readonly OutputEntry[] {
  return useSyncExternalStore(subscribe, () => entries);
}
