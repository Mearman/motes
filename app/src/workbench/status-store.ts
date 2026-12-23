import { useSyncExternalStore } from "react";
import type { WorkerRequest } from "@mearman/motes/web";

/** The model the main area shows, as the status bar and the command palette describe it. */
export interface OpenModel {
  /** The model's identifier in the library, or undefined for a model of the user's own, which is none of the library's. */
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
  /** The fragment that opens a new experiment on the model shown, once its world declares a parameter to search. */
  readonly experiment: string | undefined;
  /** The simulation's state, while one runs. */
  readonly run: RunState | undefined;
}

let status: WorkbenchStatus = { experiment: undefined, model: undefined, run: undefined };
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
 * Records the address of a new experiment on the open model; called by the viewer as the model changes.
 * @param experiment - The fragment, or undefined when there is no model on the stage or nothing in it to search.
 */
export function setExperimentHash(experiment: string | undefined): void {
  update({ ...status, experiment });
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
