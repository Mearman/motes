import {
  Accordion,
  Alert,
  Anchor,
  Button,
  Code,
  FileInput,
  Group,
  List,
  NumberInput,
  Paper,
  Progress,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconUpload from "@tabler/icons-react/icons/IconUpload";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import type { DragEvent, ReactElement } from "react";
import { mergeLogs } from "@mearman/motes-wasm";
import type {
  EvaluationRecord,
  ModelDefinition,
  ParameterSpec,
  RangeSpec,
} from "@mearman/motes-wasm";
import { findModel, withModelWorld } from "../../catalogue.ts";
import { DocumentSkeleton, ProblemState } from "../../components/states.tsx";
import { documentPage } from "../../components/pages.css.ts";
import { experimentHash, experimentsHash, modelHash } from "../../route.ts";
import type { Route } from "../../route.ts";
import { DEFAULT_SEED } from "../../viewer-state.ts";
import { announce } from "../../workbench/output-log.ts";
import { decodeExperiment, encodeExperiment } from "../codec.ts";
import { keepExperiment, keptExperiment } from "../kept-experiments.ts";
import { commandLine, defaultExperiment, problems, WHOLE } from "../experiment.ts";
import type { Experiment } from "../experiment.ts";
import { readLog } from "../log-files.ts";
import { findPreset } from "../presets.ts";
import { useExperimentRun, useSensitivity } from "../use-experiment-run.ts";
import type { AnalysisView, SearchView } from "../use-experiment-run.ts";
import { defaultWorkerCount, MAX_WORKERS } from "../workers.ts";
import { ConvergenceChart, ParallelChart, ParetoChart, SensitivityCharts } from "./charts.tsx";
import { ExperimentForm } from "./experiment-form.tsx";
import {
  breadcrumb,
  breadcrumbLink,
  breadcrumbSep,
  chartGrid,
  command as commandStyle,
  container,
  dropzone,
  emptyResultsCard,
  layout,
  logPlaceholder,
  panel,
  results,
} from "./experiments.css.ts";
import {
  BestResult,
  candidateLink,
  Downloads,
  ReplicateTable,
  RunTable,
  useRunLinks,
} from "./results.tsx";

const ICON = 16;
const SMALL_ICON = 14;
/** The scale of a progress bar. */
const PERCENT = 100;

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    announce("success", `${label} copied to the clipboard.`);
  } catch (error) {
    announce(
      "problem",
      `${label} could not be copied: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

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
 * @returns The text of the address after `#/experiment/`, once the experiment is encoded.
 */
function useExperimentAddress(experiment: Experiment): string | undefined {
  const [address, setAddress] = useState<string>();
  useEffect(() => {
    let current = true;
    void encodeExperiment(experiment).then((text) => {
      if (current) {
        window.history.replaceState(window.history.state, "", experimentHash(text));
        setAddress(text);
      }
    });

    return () => {
      current = false;
    };
  }, [experiment]);

  return address;
}

/**
 * Keeps the runs of the experiment under its address while the page shows them, so a page opened again at that address (by going back to it from a run opened from the results) shows them as they were, and a search or analysis left running carries on.
 * @param address - The text of the address after `#/experiment/`, or `undefined` before it is encoded.
 * @param search - The search as the page shows it.
 * @param analysis - The analysis as the page shows it.
 */
function useKeptRuns(
  address: string | undefined,
  search: SearchView,
  analysis: AnalysisView,
): void {
  const held = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (address === undefined) {
      return;
    }
    // The page replaced the history entry of the address it held, so nothing goes back to it.
    keepExperiment(
      address,
      { analysis, search },
      held.current === address ? undefined : held.current,
    );
    held.current = address;
  }, [address, analysis, search]);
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
 * Reads the records of dropped log files, one log per file.
 * @param files - The files.
 * @returns Each file's records.
 * @throws RangeError naming the file and line that is not a log record.
 */
async function readFiles(files: readonly File[]): Promise<EvaluationRecord[][]> {
  return Promise.all(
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
  const logs = await readFiles(files);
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
    return <DocumentSkeleton label="Opening the experiment" />;
  }
  if (opened.kind === "problem") {
    return (
      <ProblemState
        back={{ href: experimentsHash(), label: "Back to the experiments" }}
        message={opened.message}
        title={opened.title}
      />
    );
  }

  return (
    <Workbench
      address={route.kind === "experiment" ? route.state : undefined}
      initial={opened.experiment}
      model={opened.model}
      question={opened.question}
    />
  );
}

function Workbench(props: {
  /** The text of the address after `#/experiment/` the page was opened at, or `undefined` for a new experiment or a worked example. */
  readonly address: string | undefined;
  readonly initial: Experiment;
  readonly model: ModelDefinition;
  readonly question: string | undefined;
}): ReactElement {
  const { address: opening, initial, model, question } = props;
  // The runs this experiment's page showed when it was left, read once as the page opens.
  const [kept] = useState(() => (opening === undefined ? undefined : keptExperiment(opening)));
  const [experiment, setExperiment] = useState(initial);
  const [workers, setWorkers] = useState(() => defaultWorkerCount(navigator.hardwareConcurrency));
  const [fileProblem, setFileProblem] = useState<string>();
  const [merged, setMerged] = useState<string>();
  const [analysisFileProblem, setAnalysisFileProblem] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const filesId = useId();
  const analysisFilesId = useId();
  // Clears the picker's own input after a choice, so choosing the same file again starts it again.
  const resetFiles = useRef<() => void>(null);
  const resetAnalysisFiles = useRef<() => void>(null);
  const run = useExperimentRun(kept?.search);
  const sensitivity = useSensitivity(kept?.analysis);
  const metrics = useMemo(() => metricNames(model, experiment), [model, experiment]);
  const address = useExperimentAddress(experiment);
  useKeptRuns(address, run.view, sensitivity.view);
  // Leaving the page stopped its workers, so a search or analysis it left running starts again: the search from the runs it had told, which reproduces the uninterrupted search, and a paused search pauses again.
  const carryOn = useEffectEvent(() => {
    const search = kept?.search;
    if (
      search?.experiment !== undefined &&
      (search.status === "running" || search.status === "paused")
    ) {
      run.start(search.experiment, workers, { from: "earlier", records: search.records });
      if (search.status === "paused") {
        run.pause();
      }
    }
    if (kept?.analysis.status === "running") {
      sensitivity.analyse(kept.analysis.experiment, workers);
    }
  });
  useEffect(() => {
    carryOn();
  }, []);
  const { view } = run;
  const shown = view.experiment ?? experiment;
  const links = useRunLinks(view.experiment, view.records);
  const found = problems(experiment);
  const command = commandLine(experiment);
  const busy = view.status === "running" || view.status === "paused";
  const total = Math.floor(shown.budget / Math.max(1, shown.replicates)) * shown.replicates;
  const progress = (PERCENT * view.records.length) / Math.max(1, total);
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
        run.start(next, workers, { from: "log", records: prior });
      },
      (error: unknown) => {
        setFileProblem(error instanceof Error ? error.message : String(error));
      },
    );
  };

  const onAnalysisFiles = (files: readonly File[]): void => {
    setAnalysisFileProblem(undefined);
    if (files.length === 0) {
      return;
    }
    void readFiles(files).then(
      (logs) => {
        sensitivity.merge(experiment, logs);
      },
      (error: unknown) => {
        setAnalysisFileProblem(error instanceof Error ? error.message : String(error));
      },
    );
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);
    if (busy) {
      return;
    }
    onFiles(Array.from(event.dataTransfer.files));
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
    <div className={`${documentPage} ${container}`}>
      <Stack component="header" gap={6} mb="md">
        <nav aria-label="Breadcrumb" className={breadcrumb}>
          <Anchor className={breadcrumbLink} href={experimentsHash()} size="xs">
            Experiments
          </Anchor>
          <span aria-hidden className={breadcrumbSep}>
            /
          </span>
          <span>{model.title}</span>
        </nav>
        <Title order={1}>Experiment: {model.title}</Title>
        {question === undefined ? undefined : <Text>{question}</Text>}
        <Group align="center" gap="sm" wrap="wrap">
          <Text c="dimmed" size="sm">
            The address is a link to this experiment: open it anywhere to rerun the same search to
            the same results. <Anchor href={modelHash(model.id)}>Open the model on its own</Anchor>.
          </Text>
          <Button
            leftSection={<IconLink aria-hidden size={SMALL_ICON} />}
            onClick={() => {
              void copyText(window.location.href, "Experiment link");
            }}
            size="compact-sm"
            variant="default"
          >
            Copy experiment link
          </Button>
        </Group>
      </Stack>
      <div className={layout}>
        <ExperimentForm
          experiment={experiment}
          locked={busy}
          metrics={metrics}
          model={model}
          onChange={setExperiment}
        />
        <div className={results}>
          <Paper aria-labelledby="run-controls" className={panel} component="section" withBorder>
            <Title id="run-controls" order={2} size="h5">
              Run
            </Title>
            {found.length === 0 ? undefined : (
              <Alert color="red" role="alert" title="The settings need fixing" variant="light">
                <List size="sm">
                  {found.map((problem) => (
                    <List.Item key={problem}>{problem}</List.Item>
                  ))}
                </List>
              </Alert>
            )}
            <NumberInput
              allowDecimal={false}
              description="The number of workers changes how fast the search runs, never its results."
              disabled={busy}
              label="Workers"
              max={MAX_WORKERS}
              min={1}
              onChange={(count) => {
                if (
                  typeof count === "number" &&
                  Number.isInteger(count) &&
                  count >= 1 &&
                  count <= MAX_WORKERS
                ) {
                  setWorkers(count);
                }
              }}
              size="xs"
              value={workers}
            />
            <Group gap="xs">
              <Button
                disabled={busy || found.length > 0}
                leftSection={<IconPlayerPlay aria-hidden size={ICON} />}
                onClick={() => {
                  run.start(experiment, workers);
                }}
              >
                Run the search
              </Button>
              <Button disabled={view.status !== "running"} onClick={run.pause} variant="default">
                Pause
              </Button>
              <Button disabled={view.status !== "paused"} onClick={run.resume} variant="default">
                Resume
              </Button>
              <Button color="red" disabled={!busy} onClick={run.cancel} variant="subtle">
                Cancel
              </Button>
            </Group>
            {busy ? (
              <Group align="center" gap="xs" wrap="nowrap">
                <Progress
                  animated={view.status === "running"}
                  aria-label="Runs told"
                  flex={1}
                  value={progress}
                />
                <Text
                  c="dimmed"
                  ff="monospace"
                  size="xs"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {Math.round(progress)}%
                </Text>
              </Group>
            ) : undefined}
            <Text
              aria-live="polite"
              role="status"
              size="sm"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {statusText[view.status]} {view.records.length} of {total} runs told
              {shown.shard.count > 1
                ? ` (shard ${String(shown.shard.index)} of ${String(shown.shard.count)})`
                : ""}
              .
            </Text>
            {view.notice === undefined ? undefined : (
              <Text c="dimmed" size="sm">
                {view.notice}
              </Text>
            )}
            {view.error === undefined ? undefined : (
              <Alert color="red" role="alert" variant="light">
                {view.error}
              </Alert>
            )}
            <div
              className={dropzone}
              data-dragging={dragging ? "" : undefined}
              onDragLeave={() => {
                setDragging(false);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                if (!busy) {
                  setDragging(true);
                }
              }}
              onDrop={handleDrop}
            >
              <Group align="center" gap="xs" wrap="nowrap">
                <IconUpload aria-hidden size={SMALL_ICON} />
                <Text component="label" fw={500} htmlFor={filesId} size="sm">
                  Resume from a log, or merge shard logs (choose or drop files)
                </Text>
              </Group>
              <FileInput
                accept=".jsonl,.json,application/jsonl,text/plain"
                classNames={{ placeholder: logPlaceholder }}
                disabled={busy}
                id={filesId}
                multiple
                onChange={(files) => {
                  onFiles(files);
                  resetFiles.current?.();
                }}
                placeholder="No log chosen"
                resetRef={resetFiles}
                size="sm"
                value={[]}
              />
              <Text c="dimmed" size="xs">
                One log (from this app or motes search --out) resumes the search where it stopped
                and reproduces the uninterrupted run. Several are merged as the shards of one search
                and must hold every run exactly once.
              </Text>
              {merged === undefined ? undefined : (
                <Text role="status" size="sm">
                  {merged}
                </Text>
              )}
              {fileProblem === undefined ? undefined : (
                <Alert color="red" role="alert" variant="light">
                  {fileProblem}
                </Alert>
              )}
            </div>
            {view.log === undefined || view.experiment === undefined ? undefined : (
              <Downloads experiment={view.experiment} log={view.log} of="search" />
            )}
            <Accordion chevronPosition="left">
              <Accordion.Item value="command">
                <Accordion.Control>The same search on the command line</Accordion.Control>
                <Accordion.Panel>
                  <Stack gap="xs">
                    <Code block className={commandStyle}>
                      {command.command}
                    </Code>
                    <Group justify="space-between" wrap="wrap">
                      {command.unsupported.length === 0 ? (
                        <Text c="dimmed" size="sm">
                          This command runs the same search and writes the same log.
                        </Text>
                      ) : (
                        <Text c="dimmed" size="sm">
                          The command line has no flag for {command.unsupported.join(", ")}, so this
                          command runs a different search; set them here instead.
                        </Text>
                      )}
                      <Button
                        leftSection={<IconCopy aria-hidden size={SMALL_ICON} />}
                        onClick={() => {
                          void copyText(command.command, "Command");
                        }}
                        size="compact-sm"
                        variant="default"
                      >
                        Copy command
                      </Button>
                    </Group>
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
          </Paper>
          {view.summary === undefined || view.experiment === undefined ? (
            <Paper className={emptyResultsCard} p="md" radius="md" withBorder>
              <Stack gap="xs">
                <Title order={3} size="h6">
                  Results will appear here
                </Title>
                <Text c="dimmed" size="sm">
                  Run the search to see its convergence, every run, the candidates in parallel
                  coordinates and, with several objectives, the Pareto front.
                </Text>
              </Stack>
            </Paper>
          ) : (
            <>
              <BestResult experiment={view.experiment} links={links} summary={view.summary} />
              <div className={chartGrid}>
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
          <Paper
            aria-labelledby="sensitivity-results"
            className={panel}
            component="section"
            withBorder
          >
            <Title id="sensitivity-results" order={2} size="h5">
              Sensitivity
            </Title>
            <Text c="dimmed" size="sm">
              How much each varied parameter moves {experiment.sensitivity.metric}, by the{" "}
              {experiment.sensitivity.method.name === "morris" ? "Morris" : "Sobol"} method set in
              the form.
              {experiment.shard.count > 1
                ? ` Only shard ${String(experiment.shard.index)} of ${String(experiment.shard.count)} of the design's runs is performed, as motes analyse --shard ${String(experiment.shard.index)}/${String(experiment.shard.count)}; merge the logs of every shard to get the indices.`
                : ""}
            </Text>
            <Group gap="xs">
              <Button
                disabled={sensitivity.view.status === "running" || found.length > 0}
                onClick={() => {
                  sensitivity.analyse(experiment, workers);
                }}
                variant="light"
              >
                Analyse sensitivity
              </Button>
              <Button
                color="red"
                disabled={sensitivity.view.status !== "running"}
                onClick={sensitivity.cancel}
                variant="subtle"
              >
                Cancel the analysis
              </Button>
            </Group>
            <Stack gap={4}>
              <Text component="label" fw={500} htmlFor={analysisFilesId} size="sm">
                Merge the logs of the analysis&apos;s shards (choose files)
              </Text>
              <FileInput
                accept=".jsonl,.json,application/jsonl,text/plain"
                classNames={{ placeholder: logPlaceholder }}
                disabled={sensitivity.view.status === "running"}
                id={analysisFilesId}
                multiple
                onChange={(files) => {
                  onAnalysisFiles(files);
                  resetAnalysisFiles.current?.();
                }}
                placeholder="No log chosen"
                resetRef={resetAnalysisFiles}
                size="sm"
                value={[]}
              />
              <Text c="dimmed" size="xs">
                The logs of all the shards of one analysis, from this app, merge into the indices of
                the whole analysis under the settings in the form; they must hold every run exactly
                once.
              </Text>
              {analysisFileProblem === undefined ? undefined : (
                <Alert color="red" role="alert" variant="light">
                  {analysisFileProblem}
                </Alert>
              )}
            </Stack>
            {sensitivity.view.status === "running" ? (
              <Text role="status" size="sm">
                {sensitivity.view.done} of {sensitivity.view.total} runs done.
              </Text>
            ) : undefined}
            {sensitivity.view.status === "failed" ? (
              <Alert color="red" role="alert" variant="light">
                {sensitivity.view.error}
              </Alert>
            ) : undefined}
            {sensitivity.view.status === "shard" ? (
              <>
                <Text role="status" size="sm">
                  Shard {experiment.shard.index} of {experiment.shard.count} done:{" "}
                  {sensitivity.view.records.length} runs.
                </Text>
                <Downloads
                  experiment={sensitivity.view.experiment}
                  log={sensitivity.view.records}
                  of="analysis"
                />
              </>
            ) : undefined}
            {sensitivity.view.status === "done" ? (
              <SensitivityCharts outcome={sensitivity.view.outcome} />
            ) : undefined}
          </Paper>
        </div>
      </div>
    </div>
  );
}
