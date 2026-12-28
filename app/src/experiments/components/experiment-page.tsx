import {
  Accordion,
  Alert,
  Anchor,
  Button,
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
import IconArrowDown from "@tabler/icons-react/icons/IconArrowDown";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconUpload from "@tabler/icons-react/icons/IconUpload";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import type { DragEvent, ReactElement } from "react";
import { mergeLogs, observedNames } from "@mearman/motes-wasm";
import type { EvaluationRecord } from "@mearman/motes-wasm";
import { DocumentSkeleton, ProblemState } from "../../components/states.tsx";
import { documentPage } from "../../components/pages.css.ts";
import { awaitedHeading } from "../../page-heading.ts";
import { experimentHash, experimentsHash } from "../../route.ts";
import { codeLanguageOf } from "../../runtime/code-language.ts";
import { approveCode } from "../../runtime/run-approval.ts";
import { announce } from "../../workbench/output-log.ts";
import { encodeExperiment } from "../codec.ts";
import { keepExperiment, keptExperiment } from "../kept-experiments.ts";
import { commandLine, problems, searchedSpace, WHOLE } from "../experiment.ts";
import type { Experiment } from "../experiment.ts";
import { madeFrom, shownRuns } from "../judging.ts";
import { readLog } from "../log-files.ts";
import { openExperiment } from "../open-route.ts";
import type { ExperimentRoute, Opened } from "../open-route.ts";
import type { Target } from "../target.ts";
import { useExperimentRun, useSensitivity } from "../use-experiment-run.ts";
import type { AnalysisView, SearchView } from "../use-experiment-run.ts";
import { defaultWorkerCount, workerBound } from "../workers.ts";
import { AskToRun } from "./ask-to-run.tsx";
import { CommandPanel } from "./command-panel.tsx";
import { ConvergenceChart, ParallelChart, ParetoChart } from "./charts.tsx";
import { SensitivityCharts } from "./sensitivity-charts.tsx";
import { ExperimentForm } from "./experiment-form.tsx";
import {
  breadcrumb,
  breadcrumbLink,
  breadcrumbSep,
  chartGrid,
  container,
  dropzone,
  emptyResultsCard,
  layout,
  panel,
  results,
} from "./experiments.css.ts";
import {
  appAddress,
  BestResult,
  Downloads,
  ReplicateTable,
  runKey,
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
  readonly route: ExperimentRoute;
}

/**
 * The experiment page: the settings, the run controls with the worker count, a place to resume from a log or merge shard logs, and the live views.
 * @param props - The route.
 * @returns The page.
 */
export function ExperimentPage(props: ExperimentPageProps): ReactElement {
  const { route } = props;
  const [opened, setOpened] = useState<Opened>();
  // How many times the user let the page run a link's code, each of which opens the route again.
  const [allowed, setAllowed] = useState(0);
  // What the page waits for: the route to open or, once the user has let the code run, its language and its model.
  const [waiting, setWaiting] = useState("Opening the experiment");
  useEffect(() => {
    let current = true;
    let target: Target | undefined;
    void openExperiment(route).then((result) => {
      if (result.kind === "open") {
        ({ target } = result);
      }
      if (current) {
        setOpened(result);
      } else {
        target?.close();
      }
    });

    return () => {
      current = false;
      target?.close();
    };
  }, [allowed, route]);

  if (opened === undefined) {
    return <DocumentSkeleton heading={awaitedHeading(route)} label={waiting} />;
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

  if (opened.kind === "ask") {
    const { source } = opened;

    return (
      <AskToRun
        onRun={() => {
          approveCode(source);
          setWaiting(
            codeLanguageOf(source) === "python"
              ? "Starting Python and reading the model"
              : "Reading the model",
          );
          setOpened(undefined);
          setAllowed(allowed + 1);
        }}
        source={source}
      />
    );
  }

  return (
    <Workbench
      address={route.kind === "experiment" ? route.state : undefined}
      initial={opened.experiment}
      model={opened.model}
      question={opened.question}
      target={opened.target}
    />
  );
}

function Workbench(props: {
  /** The text of the address after `#/experiment/` the page was opened at, or `undefined` for a new experiment or a worked example. */
  readonly address: string | undefined;
  readonly initial: Experiment;
  /** The fragment that opens the model on its own. */
  readonly model: string;
  readonly question: string | undefined;
  readonly target: Target;
}): ReactElement {
  const { address: opening, initial, model, question, target } = props;
  const bound = workerBound(target.program?.language);
  // The runs this experiment's page showed when it was left, read once as the page opens.
  const [kept] = useState(() => (opening === undefined ? undefined : keptExperiment(opening)));
  const [experiment, setExperiment] = useState(initial);
  const [workers, setWorkers] = useState(() =>
    defaultWorkerCount(navigator.hardwareConcurrency, bound),
  );
  const [fileProblem, setFileProblem] = useState<string>();
  const [merged, setMerged] = useState<string>();
  const [analysisFileProblem, setAnalysisFileProblem] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const filesId = useId();
  const analysisFilesId = useId();
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  // Clears the picker's own input after a choice, so choosing the same file again starts it again.
  const resetFiles = useRef<() => void>(null);
  const resetAnalysisFiles = useRef<() => void>(null);
  const run = useExperimentRun(kept?.search, target);
  const sensitivity = useSensitivity(kept?.analysis, target);
  const reported = useMemo(() => target.metrics(experiment.values), [experiment.values, target]);
  const observed = experiment.observe !== undefined;
  const metrics = useMemo(
    () => (observed ? observedNames(reported) : reported),
    [observed, reported],
  );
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
  const links = useRunLinks(view.experiment, target, view.records);
  // A chart's mark opens the run that decided the candidate's first objective, or its first run when it is judged by their mean.
  const linkOf = (id: number): string | undefined => {
    const [shownRun] = shownRuns(shown, view.records, id);

    return shownRun === undefined ? undefined : links.get(runKey(shownRun.run));
  };
  const made = madeFrom(shown);
  const found = problems(experiment, metrics);
  const command = commandLine(experiment, appAddress());
  const busy = view.status === "running" || view.status === "paused";
  const total = Math.floor(shown.budget / Math.max(1, shown.replicates)) * shown.replicates;
  const progress = (PERCENT * view.records.length) / Math.max(1, total);
  const { parameters } = target;
  const space = useMemo(
    // The engine has taken the ranges of a search that has results; those of the form may not fit the model yet.
    () => (view.summary === undefined ? {} : searchedSpace(shown, parameters)),
    [parameters, shown, view.summary],
  );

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
          <span>{target.title}</span>
        </nav>
        <Title order={1}>Experiment: {target.title}</Title>
        {question === undefined ? undefined : <Text>{question}</Text>}
        <Group align="center" gap="sm" wrap="wrap">
          <Text c="dimmed" size="sm">
            The address is a link to this experiment: open it anywhere to rerun the same search to
            the same results. <Anchor href={model}>Open the model on its own</Anchor>.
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
          metrics={reported}
          model={target}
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
              max={bound}
              min={1}
              onChange={(count) => {
                if (
                  typeof count === "number" &&
                  Number.isInteger(count) &&
                  count >= 1 &&
                  count <= bound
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
                  aria-label="Runs finished"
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
              {statusText[view.status]} {view.records.length} of {total} runs finished
              {shown.shard.count > 1
                ? ` (shard ${String(shown.shard.index)} of ${String(shown.shard.count)})`
                : ""}
              .
            </Text>
            {view.summary === undefined ? undefined : (
              <Button
                leftSection={<IconArrowDown aria-hidden size={SMALL_ICON} />}
                onClick={() => {
                  // Focus alone leaves the page where it is while a line of the heading shows at its foot.
                  resultsHeading.current?.focus({ preventScroll: true });
                  resultsHeading.current?.scrollIntoView({ block: "start" });
                }}
                size="compact-sm"
                style={{ alignSelf: "flex-start" }}
                variant="light"
              >
                See the results
              </Button>
            )}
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
              <Downloads experiment={view.experiment} log={view.log} of="search" target={target} />
            )}
            {command === undefined ? undefined : (
              <Accordion chevronPosition="left">
                <Accordion.Item value="command">
                  <Accordion.Control>The same search on the command line</Accordion.Control>
                  <Accordion.Panel>
                    <CommandPanel
                      command={command}
                      onCopy={() => {
                        void copyText(command.command, "Command");
                      }}
                    />
                  </Accordion.Panel>
                </Accordion.Item>
              </Accordion>
            )}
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
              <Title order={2} ref={resultsHeading} size="h4" tabIndex={-1}>
                Results
              </Title>
              <BestResult
                experiment={view.experiment}
                links={links}
                records={view.records}
                summary={view.summary}
              />
              <div className={chartGrid}>
                <ConvergenceChart
                  candidates={view.summary.candidates}
                  linkOf={linkOf}
                  made={made}
                  objectives={shown.objectives}
                  replicates={shown.replicates}
                />
                <ParallelChart
                  candidates={view.summary.candidates}
                  linkOf={linkOf}
                  made={made}
                  objectives={shown.objectives}
                  space={space}
                />
                {shown.objectives.length > 1 ? (
                  <ParetoChart
                    candidates={view.summary.candidates}
                    linkOf={linkOf}
                    made={made}
                    objectives={shown.objectives}
                  />
                ) : undefined}
              </div>
              <ReplicateTable
                experiment={view.experiment}
                records={view.records}
                summary={view.summary}
              />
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
                  target={target}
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
