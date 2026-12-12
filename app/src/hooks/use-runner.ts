import { useCallback, useEffect, useRef, useState } from "react";
import { parseResponse } from "@mearman/motes/web";
import type {
  FrameResponse,
  InspectionResponse,
  ReadyResponse,
  WorkerRequest,
} from "@mearman/motes/web";
import { setRunState } from "../workbench/status-store.ts";

/** What the worker last reported. */
export interface RunnerSnapshot {
  /** The layers and axes of the system built last. */
  readonly ready: ReadyResponse | undefined;
  /** The picture and metrics last drawn. */
  readonly frame: FrameResponse | undefined;
  /** The message of the last failure, cleared when a system is built again. */
  readonly error: string | undefined;
  /** What the worker last said is at the inspected cell, cleared when a system is built again. */
  readonly inspection: InspectionResponse | undefined;
}

const NOTHING: RunnerSnapshot = {
  error: undefined,
  frame: undefined,
  inspection: undefined,
  ready: undefined,
};

/**
 * Runs the simulation in a module worker for as long as the component lives.
 * @returns The latest state the worker reported, and a function that sends it a request.
 */
export function useRunner(): { snapshot: RunnerSnapshot; send: (request: WorkerRequest) => void } {
  const [snapshot, setSnapshot] = useState<RunnerSnapshot>(NOTHING);
  const worker = useRef<Worker | undefined>(undefined);

  useEffect(() => {
    const created = new Worker(new URL("../worker/runner.worker.ts", import.meta.url), {
      type: "module",
    });
    created.addEventListener("message", (event: MessageEvent<unknown>) => {
      const response = parseResponse(event.data);
      switch (response.type) {
        case "ready":
          setSnapshot((previous) => ({
            ...previous,
            error: undefined,
            inspection: undefined,
            ready: response,
          }));
          break;
        case "frame":
          setSnapshot((previous) => ({ ...previous, frame: response }));
          break;
        case "inspection":
          setSnapshot((previous) => ({ ...previous, inspection: response }));
          break;
        case "error":
          setSnapshot((previous) => ({ ...previous, error: response.message }));
          break;
      }
    });
    worker.current = created;

    return () => {
      created.terminate();
      worker.current = undefined;
    };
  }, []);

  const [seed, setSeed] = useState<number>();
  const send = useCallback((request: WorkerRequest) => {
    if (request.type === "init") {
      setSeed(request.seed);
    }
    worker.current?.postMessage(request);
  }, []);

  // The workbench's status bar and command palette read the simulation through the status store, since the viewer that owns this hook is one component among the panes.
  const { error, frame } = snapshot;
  useEffect(() => {
    setRunState({ error, playing: frame?.playing === true, seed, tick: frame?.tick }, send);
  }, [error, frame, seed, send]);
  useEffect(
    () => () => {
      setRunState(undefined, undefined);
    },
    [],
  );

  return { send, snapshot };
}
