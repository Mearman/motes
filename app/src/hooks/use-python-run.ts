import { useState } from "react";
import type { Raised } from "../document-editor/stage-findings.ts";
import { checkInPython } from "../runtime/python-check.ts";
import type { PythonCheckResult } from "../runtime/python-check.ts";
import { digestPythonModel, runPythonModel } from "../runtime/python-client.ts";
import type { PythonRunRequest, PythonRunResult } from "../runtime/python.ts";
import { stageBuilds, stageRun, useStageBuilds } from "../workbench/status-store.ts";

const DEFAULT_SEED = 1;
const DEFAULT_TICKS = 50;

/** What running Python last did: nothing, a run or a check under way, or what one of them found. */
export type PythonOutcome =
  | PythonCheckResult
  | PythonRunResult
  | { readonly type: "checking" }
  | { readonly type: "idle" }
  | { readonly type: "running" };

/** A run or a check, under way or ended, and what it is of: a run of the code, the seed and the ticks, and a check of the code and the world the stage had built. */
export type PythonAttempt = { readonly outcome: PythonOutcome; readonly source: string } & (
  | { readonly kind: "check"; readonly build: number }
  | { readonly kind: "run"; readonly seed: number; readonly ticks: number }
);

/** What the form and the stage hold now, which an attempt is compared with. */
export interface PythonSetting {
  /** How many worlds the stage has been asked to build. */
  readonly build: number;
  readonly seed: number;
  readonly ticks: number;
}

const IDLE: PythonOutcome = { type: "idle" };

/**
 * An attempt while what it found is still of what is on the page: one under way always, a run that ended until the seed or the ticks are others, and a check that ended until the stage builds another world. Stepping or playing builds none, so what a check found stays, with the tick it found it at.
 * @param attempt - The last attempt.
 * @param now - What the form and the stage hold.
 * @returns The attempt, or undefined for one that is over.
 */
export function standingAttempt(
  attempt: PythonAttempt | undefined,
  now: PythonSetting,
): PythonAttempt | undefined {
  if (attempt === undefined) {
    return undefined;
  }
  const { type } = attempt.outcome;
  const stands =
    attempt.kind === "check"
      ? attempt.build === now.build
      : attempt.seed === now.seed && attempt.ticks === now.ticks;

  return type === "running" || type === "checking" || stands ? attempt : undefined;
}

/**
 * What an attempt says of code: nothing once the code is another, unless it is still under way.
 * @param attempt - The attempt.
 * @param source - The code shown.
 * @returns The outcome.
 */
export function outcomeFor(attempt: PythonAttempt | undefined, source: string): PythonOutcome {
  if (attempt === undefined) {
    return IDLE;
  }
  const { type } = attempt.outcome;

  return type === "running" || type === "checking" || attempt.source === source
    ? attempt.outcome
    : IDLE;
}

/** What a run is started with. */
export interface PythonRunOptions {
  /** The seed and the ticks to begin with, as a link that carries a Python model gives them; the defaults without it. */
  readonly initial?: { readonly seed: number; readonly ticks: number };
  /** Called with the seed and the ticks of each run that ends with a world, which a link that carries the model records. */
  readonly onRan?: (seed: number, ticks: number) => void;
  /** Runs the model: in the worker the editor's models share unless given, as a link's code is run in a worker of its own. */
  readonly run?: (request: PythonRunRequest) => Promise<PythonRunResult>;
}

/** Running a Python model from the page, and what came of it. */
export interface PythonRun {
  readonly seed: number;
  readonly ticks: number;
  readonly setSeed: (seed: number) => void;
  readonly setTicks: (ticks: number) => void;
  /** The last attempt, while it is of what is on the page. */
  readonly attempt: PythonAttempt | undefined;
  /** The exception that attempt raised, with the code that raised it. */
  readonly raised: (Raised & { readonly text: string }) | undefined;
  /** Runs code for the ticks from the seed. */
  readonly run: (source: string) => void;
  /** Checks code against the stage at its seed, values and tick; nothing while the stage has no run. */
  readonly check: (source: string) => void;
}

/**
 * Holds what running Python found apart from the form that shows it, so the result outlives the form, which is drawn only while the Python view is.
 * @param options - What a run is started with.
 * @returns The seed, the ticks, what the last attempt found and how to start another.
 */
export function usePythonRun(options: PythonRunOptions = {}): PythonRun {
  const { initial, onRan, run: runIn = runPythonModel } = options;
  const [seed, setSeed] = useState(initial?.seed ?? DEFAULT_SEED);
  const [ticks, setTicks] = useState(initial?.ticks ?? DEFAULT_TICKS);
  const [last, setLast] = useState<PythonAttempt>();
  const build = useStageBuilds();
  const attempt = standingAttempt(last, { build, seed, ticks });
  const [raised, setRaised] = useState<Raised & { readonly text: string }>();
  const settle = (ended: PythonAttempt): void => {
    const { outcome, source } = ended;
    setRaised(
      outcome.type === "failed" && outcome.line !== undefined
        ? { line: outcome.line, message: outcome.message, text: source }
        : undefined,
    );
    setLast(ended);
  };

  return {
    attempt,
    check: (source) => {
      const stage = stageRun();
      if (stage === undefined) {
        return;
      }
      const started = stageBuilds();
      setLast({ build: started, kind: "check", outcome: { type: "checking" }, source });
      void checkInPython(source, stage, digestPythonModel).then((outcome) => {
        // A check the stage's next world cut short says so beside that world, which is the one it is of.
        const cut = outcome.type === "failed" && outcome.line === undefined;
        settle({ build: cut ? stageBuilds() : started, kind: "check", outcome, source });
      });
    },
    raised: attempt === undefined ? undefined : raised,
    run: (source) => {
      setLast({ kind: "run", outcome: { type: "running" }, seed, source, ticks });
      void runIn({ seed, source, ticks }).then((outcome) => {
        if (outcome.type === "ran") {
          onRan?.(seed, ticks);
        }
        settle({ kind: "run", outcome, seed, source, ticks });
      });
    },
    seed,
    setSeed,
    setTicks,
    ticks,
  };
}
