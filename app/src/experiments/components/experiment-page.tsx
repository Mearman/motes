import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { mergeLogs } from "@mearman/motes-wasm";
import type {
  EvaluationRecord,
  ModelDefinition,
  ParameterSpec,
  RangeSpec,
} from "@mearman/motes-wasm";
import { findModel, withModelWorld } from "../../catalogue.ts";
import { experimentHash, modelHash } from "../../route.ts";
import type { Route } from "../../route.ts";
import { DEFAULT_SEED } from "../../viewer-state.ts";
import { decodeExperiment, encodeExperiment } from "../codec.ts";
import { commandLine, defaultExperiment, problems, WHOLE } from "../experiment.ts";
import type { Experiment } from "../experiment.ts";
import { readLog } from "../log-files.ts";
import { findPreset } from "../presets.ts";
import { useExperimentRun, useSensitivity } from "../use-experiment-run.ts";
import { defaultWorkerCount, MAX_WORKERS } from "../workers.ts";
import { ConvergenceChart, ParallelChart, ParetoChart, SensitivityCharts } from "./charts.tsx";
import { ExperimentForm } from "./experiment-form.tsx";
import {
  BestResult,
  candidateLink,
  Downloads,
  ReplicateTable,
  RunTable,
  useRunLinks,
} from "./results.tsx";
import "../experiments.css";

/** What an experiment route opens to. */
type Opened =
  | {
      readonly kind: "open";
      readonly experiment: Experiment;
      readonly model: ModelDefinition;
      readonly question?: string;
    }
  | { readonly kind: "problem"; readonly title: string; readonly message: string };

function metricNames(model: ModelDefinition, experiment: Pick<Experiment, "values">): string[] {
  return withModelWorld(model, { seed: DEFAULT_SEED, values: experiment.values }, (world) =>
    Object.keys(world.metrics()),
  );
}

async function open(
  route: Extract<Route, { kind: "experiment" | "new-experiment" | "preset" }>,
): Promise<Opened> {
  let experiment: Experiment;
  let question: string | undefined;
  if (route.kind === "experiment") {
    try {
      experiment = await decodeExperiment(route.state);
    } catch (error) {
      return {
        kind: "problem",
        message: error instanceof Error ? error.message : String(error),
        title: "This experiment link cannot be read",
      };
    }
  } else if (route.kind === "preset") {
    const preset = findPreset(route.id);
    if (preset === undefined) {
      return {
        kind: "problem",
        message: `There is no worked example called ${route.id}.`,
        title: "No such example",
      };
    }
    ({ experiment, question } = preset);
  } else {
    const model = findModel(route.model);
    if (model === undefined) {
      return {
        kind: "problem",
        message: `The library has no model called ${route.model}.`,
        title: "No such model",
      };
    }
    experiment = defaultExperiment(model, metricNames(model, { values: {} }));
  }
  const model = findModel(experiment.model);
  if (model === undefined) {
    return {
      kind: "problem",
      message: `The library has no model called ${experiment.model}.`,
      title: "No such model",
    };
  }

  return { experiment, kind: "open", model, ...(question === undefined ? {} : { question }) };
}

/**
 * Keeps the address bar on the experiment as it is edited, replacing the history entry rather than adding one per keystroke, so the address is always a link that reruns it.
 * @param experiment - The experiment.
 */
function useExperimentAddress(experiment: Experiment): void {
  useEffect(() => {
    let current = true;
    void encodeExperiment(experiment).then((text) => {
      if (current) {
        window.history.replaceState(window.history.state, "", experimentHash(text));
      }
    });

    return () => {
      current = false;
    };
  }, [experiment]);
}

/**
 * The declaration of a varied parameter narrowed to the range searched, keeping its kind and scale.
 * @param spec - The model's declaration.
 * @param range - The range the experiment searches.
 * @returns The narrowed declaration.
 */
function narrowed(spec: ParameterSpec, range: RangeSpec): ParameterSpec {
  if (spec.kind === "choice") {
    return { choices: "choices" in range ? range.choices : spec.choices, kind: "choice" };
  }

  return "min" in range ? { ...spec, max: range.max, min: range.min } : spec;
}

/**
 * Reads dropped log files: one resumes the search, several are merged as its shards first.
 * @param files - The files.
 * @returns The records to resume from and whether they were merged.
 * @throws RangeError naming the file and line that is not a log record, or why the shards do not merge.
 */
async function readLogs(
  files: readonly File[],
): Promise<{ readonly prior: readonly EvaluationRecord[]; readonly merged: boolean }> {
  const logs = await Promise.all(
    files.map(async (file) => {
      try {
        return readLog(await file.text());
      } catch (error) {
        throw new RangeError(
          `${file.name}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    }),
  );
  const [only] = logs;
  if (logs.length === 1 && only !== undefined) {
    return { merged: false, prior: only };
  }
  try {
    return { merged: true, prior: mergeLogs(logs) };
  } catch (error) {
    throw new RangeError(
      `The shard logs do not make one complete search: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/** The properties of the experiment page. */
interface ExperimentPageProps {
  /** An experiment link, a new experiment on a model, or a worked example. */
  readonly route: Extract<Route, { kind: "experiment" | "new-experiment" | "preset" }>;
}

/**
 * The experiment page: the settings, the run controls with the worker count, a place to resume from a log or merge shard logs, and the live views.
 * @param props - The route.
 * @returns The page.
 */
export function ExperimentPage(props: ExperimentPageProps): ReactElement {
  const { route } = props;
  const [opened, setOpened] = useState<Opened>();
  useEffect(() => {
    let current = true;
    void open(route).then((result) => {
      if (current) {
        setOpened(result);
      }
    });

    return () => {
      current = false;
    };
  }, [route]);

  if (opened === undefined) {
    return <p role="status">Opening the experiment.</p>;
  }
  if (opened.kind === "problem") {
    return (
      <div className="problem-page" role="alert">
        <h1>{opened.title}</h1>
        <p>{opened.message}</p>
        <p>
          <a href="#/experiments">Back to the experiments</a>
        </p>
      </div>
    );
  }

  return <Workbench initial={opened.experiment} model={opened.model} question={opened.question} />;
}

function Workbench(props: {
  readonly initial: Experiment;
  readonly model: ModelDefinition;
  readonly question: string | undefined;
}): ReactElement {
  const { initial, model, question } = props;
  const [experiment, setExperiment] = useState(initial);
  const [workers, setWorkers] = useState(() => defaultWorkerCount(navigator.hardwareConcurrency));
  const [fileProblem, setFileProblem] = useState<string>();
  const [merged, setMerged] = useState<string>();
  const workersId = useId();
  const filesId = useId();
  const filesInput = useRef<HTMLInputElement>(null);
  const run = useExperimentRun();
  const sensitivity = useSensitivity();
  const metrics = useMemo(() => metricNames(model, experiment), [model, experiment]);
  useExperimentAddress(experiment);
  const { view } = run;
  const shown = view.experiment ?? experiment;
  const links = useRunLinks(view.experiment, view.records);
  const found = problems(experiment);
  const command = commandLine(experiment);
  const busy = view.status === "running" || view.status === "paused";
  const space = useMemo(() => {
    const declared: Record<string, ParameterSpec> = {};
    for (const [name, range] of Object.entries(shown.ranges)) {
      const spec = model.parameters[name];
      if (spec === undefined) {
        throw new RangeError(`${model.id} has no parameter ${name}`);
      }
      declared[name] = narrowed(spec, range);
    }

    return declared;
  }, [shown, model]);

  const onFiles = (files: readonly File[]): void => {
    setFileProblem(undefined);
    setMerged(undefined);
    if (files.length === 0) {
      return;
    }
    void readLogs(files).then(
      ({ merged: wasMerged, prior }) => {
        const next = wasMerged ? { ...experiment, shard: WHOLE } : experiment;
        if (wasMerged) {
          setExperiment(next);
          setMerged(`Merged ${String(files.length)} shard logs into ${String(prior.length)} runs.`);
        }
        run.start(next, workers, prior);
      },
      (error: unknown) => {
        setFileProblem(error instanceof Error ? error.message : String(error));
      },
    );
  };

  const statusText: Record<typeof view.status, string> = {
    cancelled: "Cancelled.",
    done: "Done.",
    failed: "Stopped by an error.",
    idle: "Not started.",
    paused: "Paused: the runs out will finish, no new ones start.",
    running: `Running on ${String(workers)} workers.`,
  };

  return (
    <div className="experiment-page">
      <header className="experiment-header">
        <h1>Experiment: {model.title}</h1>
        {question === undefined ? undefined : <p>{question}</p>}
        <p className="hint">
          The address is a link to this experiment: open it anywhere to rerun the same search to the
          same results. <a href={modelHash(model.id)}>Open the model on its own</a>.
        </p>
      </header>
      <div className="experiment-layout">
        <ExperimentForm
          experiment={experiment}
          locked={busy}
          metrics={metrics}
          model={model}
          onChange={setExperiment}
        />
        <div className="experiment-results">
          <section aria-labelledby="run-controls" className="panel">
            <h2 id="run-controls">Run</h2>
            {found.length === 0 ? undefined : (
              <ul className="problem" role="alert">
                {found.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
            <div className="field">
              <label htmlFor={workersId}>Workers</label>
              <input
                disabled={busy}
                id={workersId}
                max={MAX_WORKERS}
                min={1}
                onChange={(event) => {
                  const count = Number(event.target.value);
                  if (Number.isInteger(count) && count >= 1 && count <= MAX_WORKERS) {
                    setWorkers(count);
                  }
                }}
                type="number"
                value={workers}
              />
              <p className="hint">
                The number of workers changes how fast the search runs, never its results.
              </p>
            </div>
            <div className="buttons">
              <button
                className="primary"
                disabled={busy || found.length > 0}
                onClick={() => {
                  run.start(experiment, workers);
                }}
                type="button"
              >
                Run the search
              </button>
              <button disabled={view.status !== "running"} onClick={run.pause} type="button">
                Pause
              </button>
              <button disabled={view.status !== "paused"} onClick={run.resume} type="button">
                Resume
              </button>
              <button disabled={!busy} onClick={run.cancel} type="button">
                Cancel
              </button>
            </div>
            <p aria-live="polite" role="status">
              {statusText[view.status]} {view.records.length} of{" "}
              {Math.floor(shown.budget / Math.max(1, shown.replicates)) * shown.replicates} runs
              told
              {shown.shard.count > 1
                ? ` (shard ${String(shown.shard.index)} of ${String(shown.shard.count)})`
                : ""}
              .
            </p>
            {view.notice === undefined ? undefined : <p className="hint">{view.notice}</p>}
            {view.error === undefined ? undefined : (
              <p className="problem" role="alert">
                {view.error}
              </p>
            )}
            <div className="field">
              <label htmlFor={filesId}>
                Resume from a log, or merge shard logs (choose or drop files)
              </label>
              <input
                accept=".jsonl,.json,application/jsonl,text/plain"
                disabled={busy}
                id={filesId}
                multiple
                onChange={(event) => {
                  onFiles(Array.from(event.target.files ?? []));
                  // Cleared so choosing the same file again starts it again.
                  if (filesInput.current !== null) {
                    filesInput.current.value = "";
                  }
                }}
                ref={filesInput}
                type="file"
              />
              <p className="hint">
                One log (from this app or motes search --out) resumes the search where it stopped
                and reproduces the uninterrupted run. Several are merged as the shards of one search
                and must hold every run exactly once.
              </p>
              {merged === undefined ? undefined : <p role="status">{merged}</p>}
              {fileProblem === undefined ? undefined : (
                <p className="problem" role="alert">
                  {fileProblem}
                </p>
              )}
            </div>
            {view.log === undefined || view.experiment === undefined ? undefined : (
              <Downloads experiment={view.experiment} log={view.log} />
            )}
            <details>
              <summary>The same search on the command line</summary>
              <pre className="command">{command.command}</pre>
              {command.unsupported.length === 0 ? (
                <p className="hint">This command runs the same search and writes the same log.</p>
              ) : (
                <p className="hint">
                  The command line has no flag for {command.unsupported.join(", ")}, so this command
                  runs a different search; set them here instead.
                </p>
              )}
            </details>
          </section>
          {view.summary === undefined || view.experiment === undefined ? (
            <p className="hint">
              Run the search to see its convergence, every run, the candidates in parallel
              coordinates and, with several objectives, the Pareto front.
            </p>
          ) : (
            <>
              <BestResult experiment={view.experiment} links={links} summary={view.summary} />
              <div className="chart-grid">
                <ConvergenceChart
                  candidates={view.summary.candidates}
                  linkOf={(id) => candidateLink(links, id)}
                  objectives={shown.objectives}
                  replicates={shown.replicates}
                />
                <ParallelChart
                  candidates={view.summary.candidates}
                  linkOf={(id) => candidateLink(links, id)}
                  objectives={shown.objectives}
                  space={space}
                />
                {shown.objectives.length > 1 ? (
                  <ParetoChart
                    candidates={view.summary.candidates}
                    linkOf={(id) => candidateLink(links, id)}
                    objectives={shown.objectives}
                  />
                ) : undefined}
              </div>
              <ReplicateTable experiment={view.experiment} summary={view.summary} />
              <RunTable
                experiment={view.experiment}
                links={links}
                records={view.records}
                summary={view.summary}
              />
            </>
          )}
          <section aria-labelledby="sensitivity-results" className="panel">
            <h2 id="sensitivity-results">Sensitivity</h2>
            <p className="hint">
              How much each varied parameter moves {experiment.sensitivity.metric}, by the{" "}
              {experiment.sensitivity.method.name === "morris" ? "Morris" : "Sobol"} method set in
              the form.
            </p>
            <div className="buttons">
              <button
                disabled={sensitivity.view.status === "running" || found.length > 0}
                onClick={() => {
                  sensitivity.analyse(experiment, workers);
                }}
                type="button"
              >
                Analyse sensitivity
              </button>
              <button
                disabled={sensitivity.view.status !== "running"}
                onClick={sensitivity.cancel}
                type="button"
              >
                Cancel the analysis
              </button>
            </div>
            {sensitivity.view.status === "running" ? (
              <p role="status">
                {sensitivity.view.done} of {sensitivity.view.total} runs done.
              </p>
            ) : undefined}
            {sensitivity.view.status === "failed" ? (
              <p className="problem" role="alert">
                {sensitivity.view.error}
              </p>
            ) : undefined}
            {sensitivity.view.status === "done" ? (
              <SensitivityCharts outcome={sensitivity.view.outcome} />
            ) : undefined}
          </section>
        </div>
      </div>
    </div>
  );
}
