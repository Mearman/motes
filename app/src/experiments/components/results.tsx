import { Alert, Anchor, Button, Group, List, Paper, Table, Text, Title } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { CandidateSummary, EvaluationRecord, LogSummary } from "@mearman/motes-wasm";
import { bestCandidate, formatNumber, metricValue } from "../chart-data.ts";
import type { Experiment } from "../experiment.ts";
import { csvText, jsonlText, logRows, runLinker } from "../log-files.ts";
import { frontRow, numericTable, panel } from "./experiments.css.ts";

const ICON = 16;

/** No links yet. */
const EMPTY: ReadonlyMap<string, string> = new Map();

/** A run or its record, as far as its key needs. */
interface Keyed {
  readonly candidate: { readonly id: number };
  readonly replicate: number;
}

/**
 * The share links of records, worked out a few at a time after each change so a long log never blocks the page.
 * @param experiment - The experiment the records belong to.
 * @param records - The records.
 * @returns The link of each record by its run key (`candidate/replicate`), filling in as they are made.
 */
export function useRunLinks(
  experiment: Experiment | undefined,
  records: readonly EvaluationRecord[],
): ReadonlyMap<string, string> {
  const linker = useMemo(
    () => (experiment === undefined ? undefined : runLinker(experiment, "")),
    [experiment],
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
 * The link that opens a candidate's first replicate.
 * @param links - The links by run key.
 * @param id - The candidate's id.
 * @returns The link, once made.
 */
export function candidateLink(links: ReadonlyMap<string, string>, id: number): string | undefined {
  return links.get(`${String(id)}/0`);
}

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** The app's own address, put before the links in a downloaded log so they open from anywhere. */
function appAddress(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

/** The properties of the downloads. */
interface DownloadsProps {
  readonly experiment: Experiment;
  /** The finished log. */
  readonly log: readonly EvaluationRecord[];
}

/**
 * The downloads of a finished log: JSON lines and CSV, the bytes `motes search --out` and `--csv` write for the same experiment with `--base-url` set to this app's address.
 * @param props - The experiment and its log.
 * @returns The buttons.
 */
export function Downloads(props: DownloadsProps): ReactElement {
  const { experiment, log } = props;
  const [problem, setProblem] = useState<string>();
  const save = (kind: "jsonl" | "csv"): void => {
    void logRows(experiment, log, appAddress()).then(
      (rows) => {
        if (kind === "jsonl") {
          download(`${experiment.model}-search.jsonl`, jsonlText(rows), "application/jsonl");
        } else {
          download(`${experiment.model}-search.csv`, csvText(rows), "text/csv");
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
        Download the log (JSON lines)
      </Button>
      <Button
        leftSection={<IconDownload aria-hidden size={ICON} />}
        onClick={() => {
          save("csv");
        }}
        size="xs"
        variant="default"
      >
        Download the log (CSV)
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
  /** The run links by run key. */
  readonly links: ReadonlyMap<string, string>;
}

/**
 * The best feasible candidate of a single-objective search, or the Pareto front of several, each with a link to its run.
 * @param props - The experiment, the summary and the links.
 * @returns The answer so far.
 */
export function BestResult(props: BestResultProps): ReactElement {
  const { experiment, links, summary } = props;
  const describe = (candidate: CandidateSummary): string =>
    Object.entries(candidate.candidate.values)
      .map(([name, value]) => `${name} ${typeof value === "number" ? formatNumber(value) : value}`)
      .join(", ");
  const scores = (candidate: CandidateSummary): string =>
    experiment.objectives
      .map((objective, index) => {
        const oriented = candidate.objectives[index];

        return `${objective.name} ${oriented === undefined ? "-" : formatNumber(metricValue(objective, oriented))}`;
      })
      .join(", ");
  const open = (candidate: CandidateSummary): ReactElement => {
    const link = candidateLink(links, candidate.candidate.id);

    return link === undefined ? (
      <Text c="dimmed" component="span" size="xs">
        making link
      </Text>
    ) : (
      <Anchor href={link}>Open candidate {candidate.candidate.id} in the viewer</Anchor>
    );
  };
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
          <List size="sm" spacing={4}>
            {front.map((candidate) => (
              <List.Item key={candidate.candidate.id}>
                {describe(candidate)}: {scores(candidate)}. {open(candidate)}
              </List.Item>
            ))}
          </List>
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
        <Text size="sm">
          {describe(best)}: {scores(best)}. {open(best)}
        </Text>
      )}
    </Paper>
  );
}

/** The properties of the replicate table. */
interface ReplicateTableProps {
  readonly experiment: Experiment;
  readonly summary: LogSummary;
}

/**
 * Every candidate's replicate statistics: each objective metric's mean, spread and 95% confidence interval from the library.
 * @param props - The experiment and the summary.
 * @returns The table, or a note when there is a single replicate.
 */
export function ReplicateTable(props: ReplicateTableProps): ReactElement {
  const { experiment, summary } = props;
  if (experiment.replicates < 2) {
    return (
      <Text c="dimmed" size="sm">
        With one replicate per candidate there is no spread to show; set two or more replicates.
      </Text>
    );
  }
  const names = experiment.objectives.map((objective) => objective.name);

  return (
    <Table.ScrollContainer aria-label="Replicate summaries" minWidth={0} role="region">
      <Table className={numericTable} highlightOnHover>
        <Table.Caption>
          Replicate summaries: the mean over {experiment.replicates} replicates, its standard
          deviation and 95% confidence interval
        </Table.Caption>
        <Table.Thead>
          <Table.Tr>
            <Table.Th scope="col">Candidate</Table.Th>
            {names.map((name) => (
              <Table.Th key={name} scope="col">
                {name}: mean, sd, 95% interval
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {summary.candidates.map((candidate) => (
            <Table.Tr key={candidate.candidate.id}>
              <Table.Th scope="row">{candidate.candidate.id}</Table.Th>
              {names.map((name) => {
                const spread = candidate.replicates[name];

                return (
                  <Table.Td key={name}>
                    {spread === undefined
                      ? "-"
                      : `${formatNumber(spread.mean)}, ${formatNumber(Math.sqrt(spread.variance))}, ${formatNumber(spread.interval[0])} to ${formatNumber(spread.interval[1])}`}
                  </Table.Td>
                );
              })}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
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
 * Every run told so far: its position, candidate, replicate and seed, the varied parameters, the objective metrics and every other metric, and a link that opens the run in the viewer.
 * @param props - The experiment, the records, their candidates' standing and the links.
 * @returns The table.
 */
export function RunTable(props: RunTableProps): ReactElement {
  const { experiment, links, records, summary } = props;
  const parameters = Object.keys(experiment.ranges);
  const objectiveNames = experiment.objectives.map((objective) => objective.name);
  const [first] = records;
  const others =
    first === undefined
      ? []
      : Object.keys(first.metrics).filter((name) => !objectiveNames.includes(name));
  const standing = new Map(
    summary?.candidates.map((candidate) => [candidate.candidate.id, candidate]),
  );
  const ordered = records.toSorted(
    (a, b) => a.candidate.id - b.candidate.id || a.replicate - b.replicate,
  );

  return (
    <Table.ScrollContainer aria-label="Every run" minWidth={0} role="region">
      <Table className={numericTable} highlightOnHover stickyHeader>
        <Table.Caption>
          Every run ({records.length}); objective metrics are marked with a star, Pareto-front
          candidates with a diamond
        </Table.Caption>
        <Table.Thead>
          <Table.Tr>
            <Table.Th scope="col">Run</Table.Th>
            <Table.Th scope="col">Candidate</Table.Th>
            <Table.Th scope="col">Replicate</Table.Th>
            <Table.Th scope="col">Seed</Table.Th>
            {parameters.map((name) => (
              <Table.Th key={name} scope="col">
                {name}
              </Table.Th>
            ))}
            {objectiveNames.map((name) => (
              <Table.Th key={name} scope="col">
                {name} *
              </Table.Th>
            ))}
            {others.map((name) => (
              <Table.Th key={name} scope="col">
                {name}
              </Table.Th>
            ))}
            <Table.Th scope="col">Open</Table.Th>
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
                <Table.Td>
                  {record.candidate.id * experiment.replicates + record.replicate}
                </Table.Td>
                <Table.Td>
                  {record.candidate.id}
                  {front ? <span title="on the Pareto front"> ◆</span> : undefined}
                </Table.Td>
                <Table.Td>{record.replicate}</Table.Td>
                <Table.Td>{record.seed}</Table.Td>
                {parameters.map((name) => {
                  const value = record.candidate.values[name];

                  return (
                    <Table.Td key={name}>
                      {typeof value === "number" ? formatNumber(value) : String(value)}
                    </Table.Td>
                  );
                })}
                {[...objectiveNames, ...others].map((name) => {
                  const value = record.metrics[name];

                  return (
                    <Table.Td key={name}>
                      {value === undefined ? "-" : formatNumber(value)}
                    </Table.Td>
                  );
                })}
                <Table.Td>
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
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
