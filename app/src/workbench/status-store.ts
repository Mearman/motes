import { useSyncExternalStore } from "react";
import type { Values } from "@mearman/motes-wasm";
import type { ErrorResponse, WorkerRequest } from "@mearman/motes/web";

/** The model the main area shows, as the status bar and the command palette describe it. */
export interface OpenModel {
  /** The model's identifier in the library, or undefined for a model of the user's own, which is none of the library's. */
  readonly id: string | undefined;
  /** Its title. */
  readonly title: string;
  /** The engine major version the state was made for. */
  readonly engine: number;
}

/** What stopped the simulation: the message, which of the model's functions threw it and where in the program it ran. */
export type StageFailure = Omit<ErrorResponse, "type"> & {
  /** The program the stage ran, or undefined for a registered model. */
  readonly source: string | undefined;
};

/** What the running simulation last reported, as the status bar shows it. */
export interface RunState {
  /** The tick drawn last, or undefined before the first frame. */
  readonly tick: number | undefined;
  /** The tick a move under way has reached, or undefined when none is: before the first frame it is the only tick there is. */
  readonly reached?: number | undefined;
  /** Whether the simulation is playing. */
  readonly playing: boolean;
  /** The seed of the system built last, or undefined before the first build. */
  readonly seed: number | undefined;
  /** The value of each parameter of the system built last, or undefined before the first build. */
  readonly values: Values | undefined;
  /** The message of the last failure. */
  readonly error: string | undefined;
  /** The last failure in full, for the source to mark where it happened; undefined for one that is not the model's, as a worker that did not start. */
  readonly failure: StageFailure | undefined;
}

/** What the page can ask of the running simulation. */
export interface StageAsks {
  /** Sends the simulation's worker a request. */
  readonly send: (request: WorkerRequest) => void;
  /** The digest of the world at a tick, or a rejection when the stage no longer has that world. */
  readonly digestAt: (tick: number) => Promise<string>;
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
let runner: StageAsks | undefined;
/** How many worlds the stage has been asked to build since the page opened. */
let builds = 0;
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
 * Records the simulation's latest state and what asks it for more; called by the runner hook as it hears from its worker.
 * @param run - The state, or undefined when the simulation stops.
 * @param asks - What the page asks the running simulation with, or undefined with no simulation.
 */
export function setRunState(run: RunState | undefined, asks: StageAsks | undefined): void {
  runner = asks;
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
  runner.send(request);

  return true;
}

/** Counts a world the stage is asked to build, in place of the one it had; called by the runner hook before it asks. */
export function countStageBuild(): void {
  builds += 1;
  update(status);
}

/**
 * How many worlds the stage has been asked to build, which tells whether the world it has is still the one it had.
 * @returns The count.
 */
export function stageBuilds(): number {
  return builds;
}

/**
 * How many worlds the stage has been asked to build (`stageBuilds`), re-rendering the caller when it is asked for another and not with each frame drawn.
 * @returns The count.
 */
export function useStageBuilds(): number {
  return useSyncExternalStore(subscribe, stageBuilds);
}

/** The run on the stage: what its world was built from, the tick drawn last and its digest at any tick. */
export interface StageRun {
  readonly seed: number;
  readonly tick: number;
  readonly values: Values;
  readonly digestAt: StageAsks["digestAt"];
}

/**
 * The run on the stage as it is now.
 * @returns The run, or undefined while no world is drawn or the model has failed.
 */
export function stageRun(): StageRun | undefined {
  const { run } = status;
  if (
    runner === undefined ||
    run === undefined ||
    run.error !== undefined ||
    run.seed === undefined ||
    run.tick === undefined ||
    run.values === undefined
  ) {
    return undefined;
  }

  return { digestAt: runner.digestAt, seed: run.seed, tick: run.tick, values: run.values };
}

/**
 * Whether the stage has a run (`stageRun`), re-rendering the caller only when that changes and not with each frame drawn.
 * @returns Whether it has.
 */
export function useStageRuns(): boolean {
  return useSyncExternalStore(subscribe, () => stageRun() !== undefined);
}

/**
 * Whether a run can go no further than the tick drawn: it stopped there with an error, or was never built. A run taken back to an earlier tick can go on, as far as the tick it stopped at.
 * @param run - The run.
 * @returns Whether playing or stepping it does nothing.
 */
export function isStuck(run: Pick<RunState, "error" | "failure" | "tick">): boolean {
  const reached = run.failure?.tick;

  return (
    run.error !== undefined &&
    (reached === undefined || run.tick === undefined || run.tick >= reached)
  );
}

/**
 * Whether the model asked for last did not start: building it failed, or nothing was ever drawn. What is drawn then, if anything, is a version of the model that built before.
 * @param run - The run.
 * @returns Whether it did not.
 */
export function didNotStart(run: Pick<RunState, "error" | "failure" | "tick">): boolean {
  return (
    run.error !== undefined &&
    (run.tick === undefined || (run.failure !== undefined && run.failure.tick === undefined))
  );
}

/**
 * What stopped the simulation on the page, re-rendering the caller only when that changes and not with each frame drawn.
 * @returns The failure, or undefined while nothing has failed.
 */
export function useStageFailure(): StageFailure | undefined {
  return useSyncExternalStore(subscribe, () => status.run?.failure);
}

/**
 * The workbench's knowledge of its page, re-rendering the caller when it changes.
 * @returns The status.
 */
export function useWorkbenchStatus(): WorkbenchStatus {
  return useSyncExternalStore(subscribe, () => status);
}
