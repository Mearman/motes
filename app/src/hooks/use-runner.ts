import { useCallback, useEffect, useRef, useState } from "react";
import { parseResponse } from "@mearman/motes/web";
import type { Values } from "@mearman/motes-wasm";
import type {
  FrameResponse,
  InspectionResponse,
  ReadyResponse,
  SeekingResponse,
  SentRequest,
  Trace,
  TraceResponse,
  WorkerRequest,
} from "@mearman/motes/web";
import {
  RUNNER_FAILED_MESSAGE,
  TICK_STALLED_MESSAGE,
  createRunnerWatchdog,
  tickWatchdogMs,
} from "../runtime/runner-watchdog.ts";
import type { RunnerWatchdog } from "../runtime/runner-watchdog.ts";
import { RUNNER_STARTED } from "../runtime/runner-started.ts";
import { createStageAnswers } from "../runtime/stage-answers.ts";
import { createStageDigests, NO_STAGE_WORLD, STAGE_REBUILT } from "../runtime/stage-digests.ts";
import type { CodeLanguage } from "../document-editor/controller.ts";
import { countStageBuild, setRunState } from "../workbench/status-store.ts";
import type { StageFailure } from "../workbench/status-store.ts";

/** What the worker last reported. */
export interface RunnerSnapshot {
  /** The layers and axes of the system built last. */
  readonly ready: ReadyResponse | undefined;
  /** The picture and metrics last drawn. */
  readonly frame: FrameResponse | undefined;
  /** The message of the last failure, cleared when a system is built again. */
  readonly error: string | undefined;
  /** That failure in full when the running program answered with it. */
  readonly failure: StageFailure | undefined;
  /** What the worker last said is at the inspected cell, cleared when a system is built again. */
  readonly inspection: InspectionResponse | undefined;
  /** How far a move to a tick has got, while it is under way. */
  readonly seeking: SeekingResponse | undefined;
}

const NOTHING: RunnerSnapshot = {
  error: undefined,
  failure: undefined,
  frame: undefined,
  inspection: undefined,
  ready: undefined,
  seeking: undefined,
};

/**
 * Starts the worker that runs models written in a language: TypeScript on the WebAssembly engine, as the registered models run, or Python in Pyodide.
 * @param language - The language.
 * @returns The worker.
 */
function startWorker(language: CodeLanguage): Worker {
  return language === "python"
    ? new Worker(new URL("../worker/python-runner.worker.ts", import.meta.url), { type: "module" })
    : new Worker(new URL("../worker/runner.worker.ts", import.meta.url), { type: "module" });
}

/**
 * Runs the simulation in a module worker for as long as the component lives.
 * @param language - The language of the programs it runs; a registered model runs in the TypeScript one.
 * @returns The latest state the worker reported, and functions that send it a request, clear the inspected cell and trace a rule there: the traced program's steps for the motes in that cell, rejected when the world goes before it answers.
 */
export function useRunner(language: CodeLanguage): {
  clearInspection: () => void;
  send: (request: WorkerRequest) => void;
  snapshot: RunnerSnapshot;
  trace: (program: string) => Promise<Trace>;
} {
  const [snapshot, setSnapshot] = useState<RunnerSnapshot>(NOTHING);
  const worker = useRef<Worker | undefined>(undefined);
  const watchdog = useRef<RunnerWatchdog | undefined>(undefined);
  /** The requests numbered so far. It goes on counting over the workers of the page, so an answer never names a request sent to another worker. */
  const numbered = useRef(0);
  /** The program of the build asked for last. */
  const source = useRef<string | undefined>(undefined);

  const post = useCallback((request: WorkerRequest): boolean => {
    if (watchdog.current?.accepts(request) === false) {
      return false;
    }
    numbered.current += 1;
    const sent: SentRequest = { ...request, id: numbered.current };
    watchdog.current?.sent(sent.id, request);
    worker.current?.postMessage(sent);

    return true;
  }, []);
  const [digests] = useState(() => createStageDigests(post));
  const [traces] = useState(() => createStageAnswers<TraceResponse>(post, NO_STAGE_WORLD));
  const cancelAsked = useCallback(
    (reason: string) => {
      digests.cancel(reason);
      traces.cancel(reason);
    },
    [digests, traces],
  );

  useEffect(() => {
    let created: Worker | undefined;
    // The worker is made again after the watchdog ends it, so each one is listened to by this one function.
    const start = (): Worker => {
      const next = startWorker(language);
      // Pyodide may download as it starts, which is no tick, so the requests that wait on the start are waited for once the worker says it has started.
      if (language === "python") {
        watchdog.current?.hold();
      }
      next.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (event.data === RUNNER_STARTED) {
          watchdog.current?.release();

          return;
        }
        const response = parseResponse(event.data);
        watchdog.current?.received(response);
        switch (response.type) {
          case "answered":
            break;
          case "seeking":
            setSnapshot((previous) => ({ ...previous, seeking: response }));
            break;
          case "digest":
            digests.received(response);
            break;
          case "trace":
            traces.received(response);
            break;
          case "ready":
            setSnapshot((previous) => ({
              ...previous,
              error: undefined,
              failure: undefined,
              inspection: undefined,
              ready: response,
            }));
            break;
          case "frame":
            setSnapshot((previous) => ({ ...previous, frame: response, seeking: undefined }));
            break;
          case "inspection":
            setSnapshot((previous) => ({ ...previous, inspection: response }));
            break;
          case "error":
            {
              const { callback, message, offset, tick } = response;
              const failure = { callback, message, offset, source: source.current, tick };
              cancelAsked(message);
              setSnapshot((previous) => ({
                ...previous,
                error: message,
                failure,
                seeking: undefined,
              }));
            }
            break;
        }
      });

      // A worker whose script fails to load or throws as it starts answers nothing, and without this the page would show a build in progress until the watchdog's wait for a tick passed.
      next.addEventListener("error", () => {
        watchdog.current?.dispose();
        cancelAsked(RUNNER_FAILED_MESSAGE);
        setSnapshot((previous) => ({
          ...previous,
          error: RUNNER_FAILED_MESSAGE,
          failure: undefined,
          seeking: undefined,
        }));
      });

      return next;
    };
    // A tick that does not finish holds the worker, so the only way to stop it is to end it: the page then says so, and the next build starts a fresh worker.
    const watching = createRunnerWatchdog(() => {
      created?.terminate();
      cancelAsked(TICK_STALLED_MESSAGE);
      created = start();
      worker.current = created;
      setSnapshot((previous) => ({
        ...previous,
        error: TICK_STALLED_MESSAGE,
        failure: undefined,
        frame: previous.frame === undefined ? undefined : { ...previous.frame, playing: false },
        seeking: undefined,
      }));
    }, tickWatchdogMs(language));
    // The first worker is started once its watchdog is in place, which a Python worker's start holds.
    watchdog.current = watching;
    created = start();
    worker.current = created;

    return () => {
      watching.dispose();
      cancelAsked(NO_STAGE_WORLD);
      created?.terminate();
      worker.current = undefined;
      watchdog.current = undefined;
    };
  }, [cancelAsked, digests, language, traces]);

  const [seed, setSeed] = useState<number>();
  const [values, setValues] = useState<Values>();
  const send = useCallback(
    (request: WorkerRequest) => {
      if (request.type === "init") {
        setSeed(request.seed);
        setValues(request.values);
        source.current = request.source;
        countStageBuild();
        // The world asked about makes way for the one this builds.
        cancelAsked(STAGE_REBUILT);
        // A build ends the move under way, which sends nothing more.
        setSnapshot((previous) => ({ ...previous, seeking: undefined }));
      }
      post(request);
    },
    [cancelAsked, post],
  );
  const clearInspection = useCallback(() => {
    setSnapshot((previous) => ({ ...previous, inspection: undefined }));
  }, []);

  const trace = useCallback(
    async (program: string) => {
      const answer = await traces.ask((key) => ({ key, program, type: "trace" }));

      return answer.trace;
    },
    [traces],
  );

  // The workbench's status bar and command palette read the simulation through the status store, since the viewer that owns this hook is one component among the panes.
  const { error, failure, frame, seeking } = snapshot;
  useEffect(() => {
    setRunState(
      {
        error,
        failure,
        playing: frame?.playing === true && error === undefined,
        reached: seeking?.tick,
        seed,
        tick: frame?.tick,
        values,
      },
      { digestAt: digests.at, send },
    );
  }, [digests, error, failure, frame, seed, seeking, send, values]);
  useEffect(
    () => () => {
      setRunState(undefined, undefined);
    },
    [],
  );

  return { clearInspection, send, snapshot, trace };
}
