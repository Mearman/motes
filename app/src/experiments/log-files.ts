import type { EvaluationRecord, Metrics, ParameterValue, Values } from "@mearman/motes-wasm";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION, utf8Encode } from "@mearman/motes/web";
import type { ViewerState, ViewOptions } from "@mearman/motes/web";
import { modelHash, runHash } from "../route.ts";
import { templates } from "../templates.ts";
import { DEFAULT_SEED } from "../viewer-state.ts";
import type { Experiment } from "./experiment.ts";
import type { Target } from "./target.ts";
import type { Opening } from "./program-runs.ts";
import { displayDouble, jsonDouble } from "./rust-format.ts";

/** One line of a search log, as `motes search --out` writes it. */
export interface LogRow {
  /** The position in the unsharded log: `candidate * replicates + replicate`. */
  readonly index: number;
  readonly candidate: number;
  readonly replicate: number;
  readonly seed: number;
  /** The searched parameters, in the search space's order. */
  readonly parameters: Values;
  readonly metrics: Metrics;
  /** The share link that opens the run in the viewer. */
  readonly link: string;
}

/**
 * The view a run link opens with, as the command line chooses it: the first layer, the first two lattice axes, every axis cut through its middle, every layer drawn; axes `[0, 0]` and nothing fixed for a space without axes.
 * @param axisSizes - The cells along each lattice axis of the run's world.
 * @returns The view.
 */
export function linkView(axisSizes: readonly number[]): ViewOptions {
  return {
    axes: [0, Math.min(1, Math.max(0, axisSizes.length - 1))],
    cells: true,
    fixed: axisSizes.map((size) => Math.floor(size / 2)),
    hiddenAgents: [],
    layer: 0,
  };
}

/**
 * The fragment that opens a world of an experiment's model in the viewer, at the default view.
 * @param target - The model.
 * @param opening - What the world says of itself as it is built.
 * @param at - Which world.
 * @returns The fragment.
 */
async function worldHash(
  target: Pick<Target, "reference">,
  opening: Opening,
  at: Pick<ViewerState, "seed" | "tick">,
): Promise<string> {
  const { reference } = target;

  return runHash(
    await encodeState(
      {
        engine: ENGINE_MAJOR_VERSION,
        model: typeof reference === "string" ? { id: reference, kind: "id" } : reference,
        seed: at.seed,
        tick: at.tick,
        values: opening.values,
        view: linkView(opening.axisSizes),
      },
      deflateCodec,
      templates,
    ),
  );
}

/**
 * The fragment that opens an experiment's model on its own: a registered model's page, or a model of the user's own at its defaults.
 * @param target - The model.
 * @returns The fragment.
 */
export async function modelLink(target: Target): Promise<string> {
  return typeof target.reference === "string"
    ? modelHash(target.reference)
    : worldHash(target, await target.open({}, DEFAULT_SEED), { seed: DEFAULT_SEED, tick: 0 });
}

/**
 * A function giving the share link of each record of a log: the model with the fixed values and the record's parameters over its defaults, the record's seed, the experiment's tick count and the default view.
 * @param experiment - The experiment the records belong to.
 * @param target - Its model.
 * @param base - What goes before `#/run/`: empty for a link within the app, the app's address for a file read elsewhere.
 * @returns The function; it builds each distinct set of values' world once.
 */
export function runLinker(
  experiment: Experiment,
  target: Target,
  base: string,
): (record: EvaluationRecord) => Promise<string> {
  // Kept as they are asked for, so records of one candidate asked about together share its world.
  const opened = new Map<string, Promise<Opening>>();

  return async (record) => {
    const chosen = { ...experiment.values, ...record.candidate.values };
    const key = JSON.stringify(chosen);
    let run = opened.get(key);
    if (run === undefined) {
      run = target.open(chosen, record.seed);
      opened.set(key, run);
    }

    return `${base}${await worldHash(target, await run, { seed: record.seed, tick: experiment.ticks })}`;
  };
}

/**
 * The rows of a log with their links, in the log's order.
 * @param experiment - The experiment the log belongs to.
 * @param target - Its model.
 * @param records - The log.
 * @param base - What goes before each link's fragment.
 * @returns The rows.
 */
export async function logRows(
  experiment: Experiment,
  target: Target,
  records: readonly EvaluationRecord[],
  base: string,
): Promise<LogRow[]> {
  const link = runLinker(experiment, target, base);

  return Promise.all(
    records.map(async (record) => ({
      candidate: record.candidate.id,
      index: record.candidate.id * experiment.replicates + record.replicate,
      link: await link(record),
      metrics: record.metrics,
      parameters: record.candidate.values,
      replicate: record.replicate,
      seed: record.seed,
    })),
  );
}

/**
 * Orders text by its UTF-8 bytes, the order of the command line's metric maps.
 * @param left - A name.
 * @param right - Another.
 * @returns Negative, zero or positive.
 */
export function byteOrder(left: string, right: string): number {
  const b = utf8Encode(right);
  let difference = 0;
  const a = utf8Encode(left);
  a.some((byte, index) => {
    const other = b[index];
    // Past the end of the right name, the left one is longer and so later.
    difference = other === undefined ? 1 : byte - other;

    return difference !== 0;
  });

  return difference === 0 ? a.length - b.length : difference;
}

function jsonValue(value: ParameterValue): string {
  return typeof value === "number" ? jsonDouble(value) : JSON.stringify(value);
}

function jsonObject(entries: readonly (readonly [string, string])[]): string {
  return `{${entries.map(([name, text]) => `${JSON.stringify(name)}:${text}`).join(",")}}`;
}

/**
 * A row as one line of the command line's JSON log: its keys in order, the parameters in the space's order, the metrics by byte order, and doubles as `serde_json` writes them.
 * @param row - The row.
 * @returns The line, without its newline.
 */
export function jsonLine(row: LogRow): string {
  const parameters = Object.entries(row.parameters).map(([name, value]): [string, string] => [
    name,
    jsonValue(value),
  ]);
  const metrics = Object.entries(row.metrics)
    .toSorted(([left], [right]) => byteOrder(left, right))
    .map(([name, value]): [string, string] => [name, jsonDouble(value)]);

  return jsonObject([
    ["index", String(row.index)],
    ["candidate", String(row.candidate)],
    ["replicate", String(row.replicate)],
    ["seed", String(row.seed)],
    ["parameters", jsonObject(parameters)],
    ["metrics", jsonObject(metrics)],
    ["link", JSON.stringify(row.link)],
  ]);
}

/**
 * The log as JSON lines, what `motes search --out` writes.
 * @param rows - The rows, in log order.
 * @returns The text, each line ending in a newline.
 */
export function jsonlText(rows: readonly LogRow[]): string {
  return rows.map((row) => `${jsonLine(row)}\n`).join("");
}

function csvField(text: string): string {
  return /[\n\r",]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * The log as CSV, what `motes search --csv` writes: the index, candidate, replicate and seed, then `parameter.NAME` for each searched parameter and `metric.NAME` for each metric, then the link; the columns of the first row; parameters as Rust prints them and metrics as JSON doubles.
 * @param rows - The rows, in log order.
 * @returns The text; empty for no rows.
 * @throws RangeError when a row lacks a column of the first row.
 */
export function csvText(rows: readonly LogRow[]): string {
  const [first] = rows;
  if (first === undefined) {
    return "";
  }
  const parameters = Object.keys(first.parameters);
  const metrics = Object.keys(first.metrics).toSorted(byteOrder);
  const header = [
    "index",
    "candidate",
    "replicate",
    "seed",
    ...parameters.map((name) => `parameter.${name}`),
    ...metrics.map((name) => `metric.${name}`),
    "link",
  ];
  const lines = rows.map((row) => {
    const fields = [
      String(row.index),
      String(row.candidate),
      String(row.replicate),
      String(row.seed),
    ];
    for (const name of parameters) {
      const value = row.parameters[name];
      if (value === undefined) {
        throw new RangeError(`row ${String(row.index)} has no parameter ${name}`);
      }
      fields.push(csvField(typeof value === "number" ? displayDouble(value) : value));
    }
    for (const name of metrics) {
      const value = row.metrics[name];
      if (value === undefined) {
        throw new RangeError(`row ${String(row.index)} has no metric ${name}`);
      }
      fields.push(jsonDouble(value));
    }
    fields.push(csvField(row.link));

    return fields.join(",");
  });

  return [header.map(csvField).join(","), ...lines].map((line) => `${line}\n`).join("");
}

/** Why a log file cannot be read. */
export class LogFileError extends RangeError {}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function wholeNumber(row: Readonly<Record<string, unknown>>, key: string, line: number): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new LogFileError(`line ${String(line)}: ${key} must be a whole number`);
  }

  return value;
}

function readValues(value: unknown, line: number): Values {
  if (!isRecord(value)) {
    throw new LogFileError(`line ${String(line)}: the parameters must be an object`);
  }
  const values: Record<string, ParameterValue> = {};
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry !== "string" && typeof entry !== "number") {
      throw new LogFileError(
        `line ${String(line)}: the parameter ${name} must be a number or text`,
      );
    }
    values[name] = entry;
  }

  return values;
}

function readMetrics(value: unknown, line: number): Metrics {
  if (!isRecord(value)) {
    throw new LogFileError(`line ${String(line)}: the metrics must be an object`);
  }
  const metrics: Record<string, number> = {};
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry !== "number") {
      throw new LogFileError(`line ${String(line)}: the metric ${name} must be a number`);
    }
    metrics[name] = entry;
  }

  return metrics;
}

/**
 * Reads the records of a JSON-lines search log, as `motes search --out` and this app write it; blank lines are skipped and the index and link, which the records imply, are not needed.
 * @param text - The file's text.
 * @returns The records, in the file's order.
 * @throws LogFileError naming the first line that is not a record.
 */
export function readLog(text: string): EvaluationRecord[] {
  const records: EvaluationRecord[] = [];
  for (const [position, line] of text.split("\n").entries()) {
    const number = position + 1;
    if (line.trim() === "") {
      continue;
    }
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      throw new LogFileError(`line ${String(number)} is not JSON`);
    }
    if (!isRecord(row)) {
      throw new LogFileError(`line ${String(number)} is not an object`);
    }
    records.push({
      candidate: {
        id: wholeNumber(row, "candidate", number),
        values: readValues(row.parameters, number),
      },
      metrics: readMetrics(row.metrics, number),
      replicate: wholeNumber(row, "replicate", number),
      seed: wholeNumber(row, "seed", number),
    });
  }

  return records;
}
