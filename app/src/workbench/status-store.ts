import { useSyncExternalStore } from "react";
import type { WorkerRequest } from "@mearman/motes/web";

/** The model the main area shows, as the status bar and the command palette describe it. */
export interface OpenModel {
  /** The model's identifier in the library, or undefined for a model written as code that a link carries, which is none of the library's. */
  readonly id: string | undefined;
  /** Its title. */
  readonly title: string;
  /** The engine major version the state was made for. */
  readonly engine: number;
}

/** What the running simulation last reported, as the status bar shows it. */
export interface RunState {
  /** The tick drawn last, or undefined before the first frame. */
  readonly tick: number | undefined;
  /** Whether the simulation is playing. */
  readonly playing: boolean;
  /** The seed of the system built last, or undefined before the first build. */
  readonly seed: number | undefined;
  /** The message of the last failure. */
  readonly error: string | undefined;
}

/** What the workbench knows of the page in its main area. */
export interface WorkbenchStatus {
  /** The model open, if any. */
  readonly model: OpenModel | undefined;
  /** The simulation's state, while one runs. */
  readonly run: RunState | undefined;
}

let status: WorkbenchStatus = { model: undefined, run: undefined };
let runner: ((request: WorkerRequest) => void) | undefined;
const listeners = new Set<() => void>();

function update(next: WorkbenchStatus): void {
  status = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Records the model the main area opened, or that it closed.
 * @param model - The model, or undefined when none is open.
 */
export function setOpenModel(model: OpenModel | undefined): void {
  update({ ...status, model });
}

/**
 * Records the simulation's latest state and the function that sends it requests; called by the runner hook as it hears from its worker.
 * @param run - The state, or undefined when the simulation stops.
 * @param send - Sends the running worker a request, or undefined with no simulation.
 */
export function setRunState(
  run: RunState | undefined,
  send: ((request: WorkerRequest) => void) | undefined,
): void {
  runner = send;
  update({ ...status, run });
}

/**
 * Sends the running simulation a request, for commands given outside the viewer.
 * @param request - The request.
 * @returns Whether a simulation was running to receive it.
 */
export function sendToRunner(request: WorkerRequest): boolean {
  if (runner === undefined) {
    return false;
  }
  runner(request);

  return true;
}

/**
 * The workbench's knowledge of its page, re-rendering the caller when it changes.
 * @returns The status.
 */
export function useWorkbenchStatus(): WorkbenchStatus {
  return useSyncExternalStore(subscribe, () => status);
}
