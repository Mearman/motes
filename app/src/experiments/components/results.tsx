import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { CandidateSummary, EvaluationRecord, LogSummary } from "@mearman/motes-wasm";
import { bestCandidate, formatNumber, metricValue } from "../chart-data.ts";
import type { Experiment } from "../experiment.ts";
import { csvText, jsonlText, logRows, runLinker } from "../log-files.ts";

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
    <div className="buttons">
      <button
        onClick={() => {
          save("jsonl");
        }}
        type="button"
      >
        Download the log (JSON lines)
      </button>
      <button
        onClick={() => {
          save("csv");
        }}
        type="button"
      >
        Download the log (CSV)
      </button>
      {problem === undefined ? undefined : (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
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
      <span className="hint">making link</span>
    ) : (
      <a href={link}>Open candidate {candidate.candidate.id} in the viewer</a>
    );
  };
  if (experiment.objectives.length > 1) {
    const front = summary.candidates.filter(
      (candidate) => candidate.rank === 0 && candidate.feasible,
    );

    return (
      <section aria-labelledby="pareto-members" className="panel answer">
        <h2 id="pareto-members">Pareto front ({front.length})</h2>
        {front.length === 0 ? (
          <p className="hint">No candidate meets every bound yet.</p>
        ) : (
          <ul>
            {front.map((candidate) => (
              <li key={candidate.candidate.id}>
                {describe(candidate)}: {scores(candidate)}. {open(candidate)}
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }
  const best = bestCandidate(summary.candidates);

  return (
    <section aria-labelledby="best-result" className="panel answer">
      <h2 id="best-result">Best so far</h2>
      {best === undefined ? (
        <p className="hint">No candidate meets every bound yet.</p>
      ) : (
        <p>
          {describe(best)}: {scores(best)}. {open(best)}
        </p>
      )}
    </section>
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
      <p className="hint">
        With one replicate per candidate there is no spread to show; set two or more replicates.
      </p>
    );
  }
  const names = experiment.objectives.map((objective) => objective.name);

  return (
    <div className="table-scroll" role="region" aria-label="Replicate summaries">
      <table>
        <caption>
          Replicate summaries: the mean over {experiment.replicates} replicates, its standard
          deviation and 95% confidence interval
        </caption>
        <thead>
          <tr>
            <th scope="col">Candidate</th>
            {names.map((name) => (
              <th key={name} scope="col">
                {name}: mean, sd, 95% interval
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {summary.candidates.map((candidate) => (
            <tr key={candidate.candidate.id}>
              <th scope="row">{candidate.candidate.id}</th>
              {names.map((name) => {
                const spread = candidate.replicates[name];

                return (
                  <td key={name}>
                    {spread === undefined
                      ? "-"
                      : `${formatNumber(spread.mean)}, ${formatNumber(Math.sqrt(spread.variance))}, ${formatNumber(spread.interval[0])} to ${formatNumber(spread.interval[1])}`}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
    <div className="table-scroll" role="region" aria-label="Every run">
      <table className="runs">
        <caption>
          Every run ({records.length}); objective metrics are marked with a star, Pareto-front
          candidates with a diamond
        </caption>
        <thead>
          <tr>
            <th scope="col">Run</th>
            <th scope="col">Candidate</th>
            <th scope="col">Replicate</th>
            <th scope="col">Seed</th>
            {parameters.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
            {objectiveNames.map((name) => (
              <th key={name} scope="col">
                {name} *
              </th>
            ))}
            {others.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
            <th scope="col">Open</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((record) => {
            const key = runKey(record);
            const link = links.get(key);
            const candidate = standing.get(record.candidate.id);
            const front = candidate?.rank === 0 && candidate.feasible;

            return (
              <tr className={front ? "front-row" : undefined} key={key}>
                <td>{record.candidate.id * experiment.replicates + record.replicate}</td>
                <td>
                  {record.candidate.id}
                  {front ? <span title="on the Pareto front"> ◆</span> : undefined}
                </td>
                <td>{record.replicate}</td>
                <td>{record.seed}</td>
                {parameters.map((name) => {
                  const value = record.candidate.values[name];

                  return (
                    <td key={name}>
                      {typeof value === "number" ? formatNumber(value) : String(value)}
                    </td>
                  );
                })}
                {[...objectiveNames, ...others].map((name) => {
                  const value = record.metrics[name];

                  return <td key={name}>{value === undefined ? "-" : formatNumber(value)}</td>;
                })}
                <td>
                  {link === undefined ? (
                    <span className="hint">making link</span>
                  ) : (
                    <a aria-label={`Open run ${key} in the viewer`} href={link}>
                      Open
                    </a>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
