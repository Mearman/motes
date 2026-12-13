import { Button, Group, Progress } from "@mantine/core";
import { useEffect } from "react";
import type { ReactElement } from "react";
import { log } from "../workbench/output-log.ts";
import { statusItem } from "../workbench/workbench.css.ts";
import type { OfflineState } from "./offline-cache.ts";
import { startOffline, useOfflineState } from "./offline-store.ts";

const BYTES_PER_MEGABYTE = 1_000_000;
const PERCENT = 100;
/** The width of the progress bar in the status bar, in pixels. */
const PROGRESS_WIDTH = 64;
/** The words of the states that carry nothing to show. */
const FIXED_TEXT = {
  deferred: "Ready to work offline except Python, which is not saved while data saver is on.",
  installing: "Preparing to work offline.",
  unsupported: "Offline use needs the installed app in a browser with service workers.",
} as const;

/**
 * A size in megabytes, for the status line.
 * @param bytes - The size.
 * @returns The size with its unit.
 */
function megabytes(bytes: number): string {
  return `${(bytes / BYTES_PER_MEGABYTE).toLocaleString("en-GB", { maximumFractionDigits: 1 })} MB`;
}

/**
 * The words of the status line for a state.
 * @param state - How far the app is from working offline.
 * @returns The status text.
 */
export function offlineText(state: OfflineState): string {
  if (state.kind === "caching") {
    return `Saving for offline use: ${String(Math.floor((state.done / state.total) * PERCENT))}%.`;
  }
  if (state.kind === "ready") {
    return state.stored === undefined
      ? "Ready to work offline."
      : `Ready to work offline. ${megabytes(state.stored)} stored.`;
  }
  if (state.kind === "retrying") {
    return `Not ready to work offline: ${state.message}. Trying again (attempt ${String(state.attempt + 1)} of ${String(state.attempts)}).`;
  }
  if (state.kind === "failed") {
    return `Not ready to work offline: ${state.message}`;
  }

  return FIXED_TEXT[state.kind];
}

/**
 * The status bar's word on whether the app works offline: preparing, saving the Python runtime with its progress, ready with the space the app stores, or what stopped it, with a way to go on. Starts the background caching when it first shows, and notes in the output log when the app is ready.
 * @returns The status.
 */
export function OfflineStatus(): ReactElement {
  const state = useOfflineState();
  useEffect(() => {
    startOffline(false);
  }, []);
  useEffect(() => {
    if (state.kind === "ready") {
      log("success", "Ready to work offline.");
    }
  }, [state.kind]);

  return (
    <Group
      className={statusItem}
      data-build={__MOTES_BUILD_ID__}
      data-offline={state.kind}
      data-testid="offline-status"
      gap={4}
      role="status"
      wrap="nowrap"
    >
      <span>{offlineText(state)}</span>
      {state.kind === "caching" ? (
        <Progress.Root w={PROGRESS_WIDTH}>
          <Progress.Section
            aria-label="Saved for offline use"
            value={(state.done / state.total) * PERCENT}
          />
        </Progress.Root>
      ) : undefined}
      {state.kind === "deferred" || state.kind === "failed" ? (
        <Button
          onClick={() => {
            startOffline(true);
          }}
          color="gray"
          size="compact-xs"
          variant="subtle"
        >
          {state.kind === "deferred" ? "Save Python for offline use" : "Try again"}
        </Button>
      ) : undefined}
    </Group>
  );
}
