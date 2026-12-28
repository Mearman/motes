import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Group,
  Paper,
  Stack,
  Table,
  Text,
  Title,
  VisuallyHidden,
} from "@mantine/core";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { CandidateSummary, EvaluationRecord, LogSummary } from "@mearman/motes-wasm";
import {
  bestCandidate,
  formatNumber,
  formatValue,
  metricValue,
  resultName,
} from "../chart-data.ts";
import { download } from "../../download.ts";
import type { Experiment } from "../experiment.ts";
import { statisticsAmong } from "../observation.ts";
import type { Target } from "../target.ts";
import { madeFrom, shownRuns, worstRun } from "../judging.ts";
import type { ShownRun } from "../judging.ts";
import { csvText, jsonlText, logRows, runLinker } from "../log-files.ts";
import { scrollRegion } from "../../components/scroll-region.ts";
import {
  frontDiamond,
  frontRow,
  numericCell,
  numericTable,
  openCell,
  panel,
  resultChip,
  tableCard,
  tableHeader,
} from "./experiments.css.ts";

const ICON = 16;

/** No links yet. */
const EMPTY: ReadonlyMap<string, string> = new Map();

/** No statistics, for runs that are not observed. */
const NONE: ReadonlySet<string> = new Set();

/** A run or its record, as far as its key needs. */
interface Keyed {
  readonly candidate: { readonly id: number };
  readonly replicate: number;
}

/**
 * The share links of records, worked out a few at a time after each change so a long log never blocks the page.
 * @param experiment - The experiment the records belong to.
 * @param target - Its model.
 * @param records - The records.
 * @returns The link of each record by its run key (`candidate/replicate`), filling in as they are made.
 */
export function useRunLinks(
  experiment: Experiment | undefined,
  target: Target,
  records: readonly EvaluationRecord[],
): ReadonlyMap<string, string> {
  const linker = useMemo(
    () => (experiment === undefined ? undefined : runLinker(experiment, target, "")),
    [experiment, target],
  );
  // Links are kept with the linker that made them, so a new experiment starts with none.
  const [made, setMade] = useState<Made>({ linker, links: EMPTY });
  const links = made.linker === linker ? made.links : EMPTY;
  useEffect(() => {
    let current = true;
    const missing =
      linker === undefined ? [] : records.filter((record) => !links.has(runKey(record)));
    if (linker !== undefined && missing.length > 0) {
      void Promise.all(
        missing.map(async (record) => [runKey(record), await linker(record)] as const),
      ).then((pairs) => {
        if (current) {
          setMade((before) => ({
            linker,
            links: new Map([...(before.linker === linker ? before.links : EMPTY), ...pairs]),
          }));
        }
      });
    }

    return () => {
      current = false;
    };
  }, [linker, records, links]);

  return links;
}

/** Links and the linker that made them. */
interface Made {
  readonly linker: ((record: EvaluationRecord) => Promise<string>) | undefined;
  readonly links: ReadonlyMap<string, string>;
}

/**
 * The key a run is known by in a log.
 * @param record - A run or its record.
 * @returns `candidate/replicate`.
 */
export function runKey(record: Keyed): string {
  return `${String(record.candidate.id)}/${String(record.replicate)}`;
}

/**
 * The app's own address, put before the links in a downloaded log so they open from anywhere.
 * @returns The address, without its fragment.
 */
export function appAddress(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

/** The properties of the downloads. */
interface DownloadsProps {
  readonly experiment: Experiment;
  /** Its model, which names the files. */
  readonly target: Target;
  /** The finished log. */
  readonly log: readonly EvaluationRecord[];
  /** What the log is of, which names the files and the buttons. */
  readonly of: "analysis" | "search";
}

/**
 * The downloads of a finished log: JSON lines and CSV, the bytes `motes search --out` and `--csv` write for the same experiment with `--base-url` set to this app's address; for a shard of an analysis, the rows of its runs.
 * @param props - The experiment and its log.
 * @returns The buttons.
 */
export function Downloads(props: DownloadsProps): ReactElement {
  const { experiment, log, of, target } = props;
  const noun = of === "search" ? "log" : "analysis runs";
  const [problem, setProblem] = useState<string>();
  const save = (kind: "jsonl" | "csv"): void => {
    void logRows(experiment, target, log, appAddress()).then(
      (rows) => {
        if (kind === "jsonl") {
          download(`${target.id}-${of}.jsonl`, jsonlText(rows), "application/jsonl");
        } else {
          download(`${target.id}-${of}.csv`, csvText(rows), "text/csv");
        }
      },
      (error: unknown) => {
        setProblem(error instanceof Error ? error.message : String(error));
      },
    );
  };

  return (
    <Group gap="xs">
      <Button
        leftSection={<IconDownload aria-hidden size={ICON} />}
        onClick={() => {
          save("jsonl");
        }}
        size="xs"
        variant="default"
      >
        Download the {noun} (JSON lines)
      </Button>
      <Button
        leftSection={<IconDownload aria-hidden size={ICON} />}
        onClick={() => {
          save("csv");
        }}
        size="xs"
        variant="default"
      >
        Download the {noun} (CSV)
      </Button>
      {problem === undefined ? undefined : (
        <Alert color="red" role="alert" variant="light" w="100%">
          {problem}
        </Alert>
      )}
    </Group>
  );
}

/** The properties of the best result. */
interface BestResultProps {
  readonly experiment: Experiment;
  readonly summary: LogSummary;
  /** The runs told so far. */
  readonly records: readonly EvaluationRecord[];
  /** The run links by run key. */
  readonly links: ReadonlyMap<string, string>;
}

/** The link that opens one of the runs that show a candidate. */
function ShownRunLink(props: {
  readonly links: ReadonlyMap<string, string>;
  readonly shown: ShownRun;
}): ReactElement {
  const { run, which } = props.shown;
  const link = props.links.get(runKey(run));

  return link === undefined ? (
    <Text c="dimmed" component="span" size="xs">
      making link
    </Text>
  ) : (
    <Anchor href={link} size="xs">
      Open candidate {run.candidate.id} in the viewer{which === undefined ? "" : ` (${which})`}
    </Anchor>
  );
}

function CandidateRow(props: {
  readonly candidate: CandidateSummary;
  readonly experiment: Experiment;
  readonly records: readonly EvaluationRecord[];
  readonly links: ReadonlyMap<string, string>;
}): ReactElement {
  const { candidate, experiment, links, records } = props;
  const parameters = Object.keys(candidate.candidate.values);
  const metrics = experiment.objectives.map((objective) => objective.name);

  return (
    <Paper p="xs" radius="sm" withBorder>
      <Group align="center" gap="xs" justify="space-between" wrap="wrap">
        <Group align="center" gap={6} wrap="wrap">
          {Object.entries(candidate.candidate.values).map(([name, value]) => (
            <span className={resultChip} key={name}>
              <span>{resultName(name, "chosen", metrics)}</span>{" "}
              <strong>{formatValue(value)}</strong>
            </span>
          ))}
          {experiment.objectives.map((objective, index) => {
            const oriented = candidate.objectives[index];

            return (
              <Badge color="moss" key={objective.name} size="sm" tt="none" variant="light">
                {resultName(objective.name, "measured", parameters)}{" "}
                {oriented === undefined ? "-" : formatNumber(metricValue(objective, oriented))}
              </Badge>
            );
          })}
        </Group>
        {shownRuns(experiment, records, candidate.candidate.id).map((shown) => (
          <ShownRunLink key={runKey(shown.run)} links={links} shown={shown} />
        ))}
      </Group>
    </Paper>
  );
}

/** How the values beside the candidates were made, when each is made of several runs. */
function MadeNote(props: { readonly experiment: Experiment }): ReactElement | undefined {
  const made = madeFrom(props.experiment);

  return made === undefined ? undefined : (
    <Text c="dimmed" size="xs">
      Each measured value is {made}.
    </Text>
  );
}

/**
 * The best feasible candidate of a single-objective search, or the Pareto front of several, each with a link to its run.
 * @param props - The experiment, the summary and the links.
 * @returns The answer so far.
 */
export function BestResult(props: BestResultProps): ReactElement {
  const { experiment, links, records, summary } = props;
  if (experiment.objectives.length > 1) {
    const front = summary.candidates.filter(
      (candidate) => candidate.rank === 0 && candidate.feasible,
    );

    return (
      <Paper aria-labelledby="pareto-members" className={panel} component="section" withBorder>
        <Title id="pareto-members" order={2} size="h5">
          Pareto front ({front.length})
        </Title>
        {front.length === 0 ? (
          <Text c="dimmed" size="sm">
            No candidate meets every bound yet.
          </Text>
        ) : (
          <Stack gap="xs">
            <MadeNote experiment={experiment} />
            {front.map((candidate) => (
              <CandidateRow
                candidate={candidate}
                experiment={experiment}
                key={candidate.candidate.id}
                links={links}
                records={records}
              />
            ))}
          </Stack>
        )}
      </Paper>
    );
  }
  const best = bestCandidate(summary.candidates);

  return (
    <Paper aria-labelledby="best-result" className={panel} component="section" withBorder>
      <Title id="best-result" order={2} size="h5">
        Best so far
      </Title>
      {best === undefined ? (
        <Text c="dimmed" size="sm">
          No candidate meets every bound yet.
        </Text>
      ) : (
        <>
          <MadeNote experiment={experiment} />
          <CandidateRow candidate={best} experiment={experiment} links={links} records={records} />
        </>
      )}
    </Paper>
  );
}

/** The properties of the replicate table. */
interface ReplicateTableProps {
  readonly experiment: Experiment;
  /** The runs told so far. */
  readonly records: readonly EvaluationRecord[];
  readonly summary: LogSummary;
}

/**
 * Every candidate's replicate statistics: each objective metric's mean, spread and 95% confidence interval from the library, after its worst replicate when that is what judges it.
 * @param props - The experiment, its runs and the summary.
 * @returns The table, or a note when there is a single replicate.
 */
export function ReplicateTable(props: ReplicateTableProps): ReactElement {
  const { experiment, records, summary } = props;
  if (experiment.replicates < 2) {
    return (
      <Text c="dimmed" size="sm">
        With one replicate per candidate there is no spread to show; set two or more replicates.
      </Text>
    );
  }
  const worst = experiment.aggregate === "worst";
  const columns = `${worst ? "worst, " : ""}mean, sd, 95% interval`;
  const shown = `${worst ? "The worst replicate, which judges the candidate, then the mean" : "Mean"} over ${String(experiment.replicates)} replicates, SD, and 95% confidence interval`;

  return (
    <Paper className={tableCard} radius="md" withBorder>
      <div className={tableHeader}>
        <Title order={3} size="h6">
          Replicate summaries ({summary.candidates.length})
        </Title>
        <Text c="dimmed" size="xs">
          {shown}
        </Text>
      </div>
      <Table.ScrollContainer
        minWidth={0}
        scrollAreaProps={{ viewportProps: scrollRegion("Replicate summaries") }}
      >
        <Table className={numericTable} highlightOnHover striped>
          <VisuallyHidden component="caption">Replicate summaries. {shown}</VisuallyHidden>
          <Table.Thead>
            <Table.Tr>
              <Table.Th className={numericCell} scope="col">
                Candidate
              </Table.Th>
              {experiment.objectives.map(({ name }) => (
                <Table.Th className={numericCell} key={name} scope="col">
                  {name}: {columns}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {summary.candidates.map((candidate) => (
              <Table.Tr key={candidate.candidate.id}>
                <Table.Th className={numericCell} scope="row">
                  {candidate.candidate.id}
                </Table.Th>
                {experiment.objectives.map((objective) => {
                  const { name } = objective;
                  const spread = candidate.replicates[name];
                  const least = worst
                    ? worstRun(
                        records.filter((record) => record.candidate.id === candidate.candidate.id),
                        objective,
                      )?.metrics[name]
                    : undefined;

                  return (
                    <Table.Td className={numericCell} key={name}>
                      {spread === undefined
                        ? "-"
                        : `${least === undefined ? "" : `${formatNumber(least)}, `}${formatNumber(spread.mean)}, ${formatNumber(Math.sqrt(spread.variance))}, ${formatNumber(spread.interval[0])} to ${formatNumber(spread.interval[1])}`}
                    </Table.Td>
                  );
                })}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}

/** The properties of the run table. */
interface RunTableProps {
  readonly experiment: Experiment;
  readonly records: readonly EvaluationRecord[];
  readonly summary: LogSummary | undefined;
  /** The run links by run key. */
  readonly links: ReadonlyMap<string, string>;
}

/**
 * Every run told so far: a link that opens it in the viewer, which stays in sight as the table scrolls, its position, candidate, replicate and seed, the varied parameters, the objective metrics and every other metric. The statistics of an observed run that no objective reads are shown on request.
 * @param props - The experiment, the records, their candidates' standing and the links.
 * @returns The table.
 */
export function RunTable(props: RunTableProps): ReactElement {
  const { experiment, links, records, summary } = props;
  const [every, setEvery] = useState(false);
  const parameters = Object.keys(experiment.ranges);
  const objectiveNames = experiment.objectives.map((objective) => objective.name);
  const [first] = records;
  const others =
    first === undefined
      ? []
      : Object.keys(first.metrics).filter((name) => !objectiveNames.includes(name));
  const statistics = experiment.observe === undefined ? NONE : statisticsAmong(others);
  const listed = every ? others : others.filter((name) => !statistics.has(name));
  const metrics = [...objectiveNames, ...listed];
  const standing = new Map(
    summary?.candidates.map((candidate) => [candidate.candidate.id, candidate]),
  );
  const ordered = records.toSorted(
    (a, b) => a.candidate.id - b.candidate.id || a.replicate - b.replicate,
  );

  return (
    <Paper className={tableCard} radius="md" withBorder>
      <div className={tableHeader}>
        <Title order={3} size="h6">
          Every run ({records.length})
        </Title>
        <Text c="dimmed" size="xs">
          * objective metric · ◆ Pareto front
        </Text>
        {statistics.size === 0 ? undefined : (
          <Checkbox
            checked={every}
            label="Show every statistic"
            onChange={(event) => {
              setEvery(event.currentTarget.checked);
            }}
            size="xs"
          />
        )}
      </div>
      <Table.ScrollContainer
        minWidth={0}
        scrollAreaProps={{ viewportProps: scrollRegion("Every run") }}
      >
        <Table className={numericTable} highlightOnHover stickyHeader striped>
          <VisuallyHidden component="caption">
            Every run ({records.length}); objective metrics are marked with a star, Pareto-front
            candidates with a diamond
          </VisuallyHidden>
          <Table.Thead>
            <Table.Tr>
              <Table.Th className={openCell} scope="col">
                Open
              </Table.Th>
              <Table.Th className={numericCell} scope="col">
                Run
              </Table.Th>
              <Table.Th className={numericCell} scope="col">
                Candidate
              </Table.Th>
              <Table.Th className={numericCell} scope="col">
                Replicate
              </Table.Th>
              <Table.Th className={numericCell} scope="col">
                Seed
              </Table.Th>
              {parameters.map((name) => (
                <Table.Th className={numericCell} key={name} scope="col">
                  {resultName(name, "chosen", metrics)}
                </Table.Th>
              ))}
              {objectiveNames.map((name) => (
                <Table.Th className={numericCell} key={name} scope="col">
                  {resultName(name, "measured", parameters)} *
                </Table.Th>
              ))}
              {listed.map((name) => (
                <Table.Th className={numericCell} key={name} scope="col">
                  {resultName(name, "measured", parameters)}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {ordered.map((record) => {
              const key = runKey(record);
              const link = links.get(key);
              const candidate = standing.get(record.candidate.id);
              const front = candidate?.rank === 0 && candidate.feasible;

              return (
                <Table.Tr className={front ? frontRow : undefined} key={key}>
                  <Table.Td className={openCell}>
                    {link === undefined ? (
                      <Text c="dimmed" component="span" size="xs">
                        making link
                      </Text>
                    ) : (
                      <Anchor aria-label={`Open run ${key} in the viewer`} href={link}>
                        Open
                      </Anchor>
                    )}
                  </Table.Td>
                  <Table.Td className={numericCell}>
                    {record.candidate.id * experiment.replicates + record.replicate}
                  </Table.Td>
                  <Table.Td className={numericCell}>
                    {record.candidate.id}
                    {front ? (
                      <span className={frontDiamond} title="on the Pareto front">
                        {" "}
                        ◆
                      </span>
                    ) : undefined}
                  </Table.Td>
                  <Table.Td className={numericCell}>{record.replicate}</Table.Td>
                  <Table.Td className={numericCell}>{record.seed}</Table.Td>
                  {parameters.map((name) => (
                    <Table.Td className={numericCell} key={name}>
                      {formatValue(record.candidate.values[name])}
                    </Table.Td>
                  ))}
                  {metrics.map((name) => {
                    const value = record.metrics[name];

                    return (
                      <Table.Td className={numericCell} key={name}>
                        {value === undefined ? "-" : formatNumber(value)}
                      </Table.Td>
                    );
                  })}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}
