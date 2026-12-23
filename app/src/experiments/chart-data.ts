import type {
  AnalysisOutcome,
  CandidateSummary,
  ObjectiveSpec,
  ParameterSpec,
  ParameterValue,
} from "@mearman/motes-wasm";

/** Where a value sits on an axis whose range is a single value. */
const MIDDLE = 0.5;

/** A point of a chart in data units. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * An objective in the units of its metric: the engine orients every objective so smaller is better, and a maximised one is shown as the metric it maximises.
 * @param spec - The objective.
 * @param oriented - The oriented value the searcher was told.
 * @returns The metric's value.
 */
export function metricValue(spec: ObjectiveSpec, oriented: number): number {
  return spec.direction === "maximise" ? -oriented : oriented;
}

/**
 * The best value of the first objective found so far against the model runs spent, one step per candidate in id order, which is the order the searcher proposed them: the convergence of the search. Infeasible candidates, which break a bound, never count as best.
 * @param candidates - The summarised candidates, in id order.
 * @param objective - The first objective.
 * @param replicates - The runs each candidate costs.
 * @returns One point per candidate that improved on the best so far, and a last point carrying the best to the end.
 */
export function convergence(
  candidates: readonly CandidateSummary[],
  objective: ObjectiveSpec,
  replicates: number,
): Point[] {
  const points: Point[] = [];
  let best = Number.POSITIVE_INFINITY;
  for (const [position, candidate] of candidates.entries()) {
    const [value] = candidate.objectives;
    const runs = (position + 1) * replicates;
    if (candidate.feasible && value !== undefined && value < best) {
      best = value;
      points.push({ x: runs, y: metricValue(objective, value) });
    }
  }
  const last = points.at(-1);
  const spent = candidates.length * replicates;
  if (last !== undefined && last.x < spent) {
    points.push({ x: spent, y: last.y });
  }

  return points;
}

/**
 * The candidate with the smallest first objective among the feasible ones, the earliest on a tie, as the library's `best_evaluation` picks it.
 * @param candidates - The summarised candidates, in id order.
 * @returns The best, or `undefined` when none is feasible.
 */
export function bestCandidate(
  candidates: readonly CandidateSummary[],
): CandidateSummary | undefined {
  let best: CandidateSummary | undefined;
  for (const candidate of candidates) {
    const [value] = candidate.objectives;
    const held = best === undefined ? undefined : best.objectives[0];
    if (candidate.feasible && value !== undefined && (held === undefined || value < held)) {
      best = candidate;
    }
  }

  return best;
}

/**
 * Where a value lies along a parameter's declared range, from 0 to 1, on the parameter's own scale: logarithmic for a log-scaled real parameter, linear otherwise, and evenly spaced by position for a choice.
 * @param spec - The parameter's declaration.
 * @param value - A value of it.
 * @returns The position; a degenerate range puts every value in the middle.
 */
export function positionOnAxis(spec: ParameterSpec, value: ParameterValue): number {
  if (spec.kind === "choice") {
    const index = spec.choices.indexOf(value);

    return spec.choices.length > 1 ? index / (spec.choices.length - 1) : MIDDLE;
  }
  if (typeof value !== "number") {
    throw new RangeError(`a ${spec.kind} parameter cannot take ${value}`);
  }
  const logarithmic = spec.kind === "real" && spec.scale === "log";
  const scale = (x: number): number => (logarithmic ? Math.log(x) : x);
  const span = scale(spec.max) - scale(spec.min);

  return span === 0 ? MIDDLE : (scale(value) - scale(spec.min)) / span;
}

/** One axis of a parallel-coordinates view: a parameter over its declared range, or an objective over the values found. */
export interface ParallelAxis {
  readonly name: string;
  readonly label: string;
  /** The axis's ends in data units, for the tick labels. */
  readonly low: string;
  readonly high: string;
}

/** One candidate's line across the axes: a position from 0 to 1 on each. */
export interface ParallelLine {
  readonly id: number;
  readonly positions: readonly number[];
  /** Whether the candidate is on the Pareto front. */
  readonly front: boolean;
  readonly feasible: boolean;
}

/** The axes and lines of a parallel-coordinates view. */
export interface ParallelView {
  readonly axes: readonly ParallelAxis[];
  readonly lines: readonly ParallelLine[];
}

function spread(values: readonly number[]): { readonly low: number; readonly high: number } {
  return { high: Math.max(...values), low: Math.min(...values) };
}

/** The labels of the two ends of a parameter's declared range. */
function rangeEnds(
  name: string,
  spec: ParameterSpec,
): { readonly low: string; readonly high: string } {
  if (spec.kind !== "choice") {
    return { high: String(spec.max), low: String(spec.min) };
  }
  const [first] = spec.choices;
  const last = spec.choices.at(-1);
  if (first === undefined || last === undefined) {
    throw new RangeError(`the choice parameter ${name} has no choices`);
  }

  return { high: String(last), low: String(first) };
}

/** One objective's metric values over the feasible candidates. */
function objectiveValues(
  candidates: readonly CandidateSummary[],
  objective: ObjectiveSpec,
  index: number,
): number[] {
  return candidates.flatMap((candidate) => {
    const value = candidate.objectives[index];

    return candidate.feasible && value !== undefined ? [metricValue(objective, value)] : [];
  });
}

/**
 * The parallel-coordinates view of the candidates: one axis per varied parameter over its declared range (log scale respected), then one per objective over the feasible values found, smaller at the bottom when minimised and larger at the top when maximised. An infeasible candidate has no position on the objective axes.
 * @param candidates - The summarised candidates.
 * @param space - The varied parameters' declarations, in the search space's order.
 * @param objectives - The objectives.
 * @returns The view.
 */
export function parallelView(
  candidates: readonly CandidateSummary[],
  space: Readonly<Record<string, ParameterSpec>>,
  objectives: readonly ObjectiveSpec[],
): ParallelView {
  const parameters = Object.entries(space);
  const scored = objectives.map((objective, index) => ({
    index,
    objective,
    range: spread(objectiveValues(candidates, objective, index)),
  }));
  const axes: ParallelAxis[] = [
    ...parameters.map(([name, spec]): ParallelAxis => ({
      ...rangeEnds(name, spec),
      label: name,
      name,
    })),
    ...scored.map(({ objective, range }): ParallelAxis => ({
      high: formatNumber(range.high),
      label: `${objective.name} (${objective.direction === "minimise" ? "min" : "max"})`,
      low: formatNumber(range.low),
      name: objective.name,
    })),
  ];
  const lines = candidates.map((candidate): ParallelLine => {
    const along = parameters.map(([name, spec]) => {
      const value = candidate.candidate.values[name];
      if (value === undefined) {
        throw new RangeError(`candidate ${String(candidate.candidate.id)} has no value of ${name}`);
      }

      return positionOnAxis(spec, value);
    });
    const placed = scored.map(({ index, objective, range }) => {
      const value = candidate.objectives[index];
      if (!candidate.feasible || value === undefined) {
        return Number.NaN;
      }

      return range.high === range.low
        ? MIDDLE
        : (metricValue(objective, value) - range.low) / (range.high - range.low);
    });

    return {
      feasible: candidate.feasible,
      front: candidate.rank === 0,
      id: candidate.candidate.id,
      positions: [...along, ...placed],
    };
  });

  return { axes, lines };
}

/** A candidate in the objective plane of two objectives, in their metrics' units. */
export interface ParetoPoint extends Point {
  readonly id: number;
  readonly rank: number;
}

/**
 * The feasible candidates in the plane of two objectives, with their non-dominated rank over every objective, and the front among them traced in order of the first axis.
 * @param candidates - The summarised candidates.
 * @param objectives - Every objective.
 * @param pair - The indices of the objectives on the horizontal and vertical axes.
 * @returns The points and the front.
 */
export function paretoPlane(
  candidates: readonly CandidateSummary[],
  objectives: readonly ObjectiveSpec[],
  pair: readonly [number, number],
): { readonly points: readonly ParetoPoint[]; readonly front: readonly ParetoPoint[] } {
  const [across, up] = pair;
  const acrossSpec = objectives[across];
  const upSpec = objectives[up];
  if (acrossSpec === undefined || upSpec === undefined) {
    throw new RangeError(`there are no objectives ${String(across)} and ${String(up)}`);
  }
  const points = candidates.flatMap((candidate): ParetoPoint[] => {
    const x = candidate.objectives[across];
    const y = candidate.objectives[up];
    if (!candidate.feasible || x === undefined || y === undefined) {
      return [];
    }

    return [
      {
        id: candidate.candidate.id,
        rank: candidate.rank,
        x: metricValue(acrossSpec, x),
        y: metricValue(upSpec, y),
      },
    ];
  });
  const front = points
    .filter((point) => point.rank === 0)
    .toSorted((a, b) => a.x - b.x || a.y - b.y);

  return { front, points };
}

/** One bar of a sensitivity chart, with an optional interval. */
export interface Bar {
  readonly label: string;
  readonly value: number;
  readonly interval?: readonly [number, number];
}

/** The bars of a sensitivity chart, grouped by the index they show. */
export interface BarGroup {
  readonly title: string;
  readonly bars: readonly Bar[];
}

/**
 * The bars of a sensitivity analysis: for Morris, mu* (the mean absolute elementary effect, the parameter's importance) and sigma (their spread, interaction or non-linearity); for Sobol, the first-order and total-effect indices with their bootstrap intervals.
 * @param outcome - The analysis's outcome.
 * @returns The groups, each with one bar per parameter in the outcome's order.
 */
export function sensitivityBars(outcome: AnalysisOutcome): BarGroup[] {
  if (outcome.method === "morris") {
    const entries = Object.entries(outcome.parameters);

    return [
      {
        bars: entries.map(([label, indices]) => ({ label, value: indices.muStar })),
        title: "mu* (importance)",
      },
      {
        bars: entries.map(([label, indices]) => ({ label, value: indices.sigma })),
        title: "sigma (interaction)",
      },
    ];
  }
  const entries = Object.entries(outcome.parameters);

  return [
    {
      bars: entries.map(([label, indices]) => ({
        interval: indices.firstOrder.interval,
        label,
        value: indices.firstOrder.value,
      })),
      title: "First-order index",
    },
    {
      bars: entries.map(([label, indices]) => ({
        interval: indices.total.interval,
        label,
        value: indices.total.value,
      })),
      title: "Total-effect index",
    },
  ];
}

/** A linear map from data units to pixels. */
export interface Scale {
  readonly low: number;
  readonly high: number;
  /** The pixel of a value. */
  readonly at: (value: number) => number;
}

/**
 * A linear scale from a data range to a pixel range; an empty or degenerate range is widened by one unit each way so a single value sits in the middle.
 * @param values - The values to fit.
 * @param pixels - The pixel of the smallest and the largest value.
 * @returns The scale.
 */
export function linearScale(values: readonly number[], pixels: readonly [number, number]): Scale {
  const finite = values.filter((value) => Number.isFinite(value));
  const found = finite.length === 0 ? { high: 1, low: -1 } : spread(finite);
  const flat = found.high === found.low;
  const low = flat ? found.low - 1 : found.low;
  const high = flat ? found.high + 1 : found.high;
  const [start, end] = pixels;

  return { at: (value) => start + ((value - low) / (high - low)) * (end - start), high, low };
}

/** Significant digits shown on chart labels and in the table. */
const SIGNIFICANT = 4;

/**
 * A number short enough for an axis label or a table cell: whole numbers as they are, others to four significant digits.
 * @param value - The number.
 * @returns Its label, or a dash for a value that is not finite.
 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "-";
  }

  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(SIGNIFICANT)));
}

/**
 * A parameter's value short enough for a table cell: a number as {@link formatNumber} gives it, a choice by its name.
 * @param value - The value, absent for a parameter the run did not have.
 * @returns Its label, or a dash for an absent value.
 */
export function formatValue(value: ParameterValue | undefined): string {
  if (value === undefined) {
    return "-";
  }

  return typeof value === "number" ? formatNumber(value) : value;
}

/** A label to place along an axis: its text and the pixel its centre belongs at. */
export interface AxisLabel {
  readonly at: number;
  readonly text: string;
}

/** Where a label is drawn: the pixel of its centre and the row it takes, 0 nearest the axis. */
export interface PlacedLabel {
  readonly centre: number;
  readonly row: number;
}

/** The least gap in pixels between two labels of a row. */
const LABEL_SPACING = 8;

/**
 * Places labels along an axis so that none crosses the drawing's edges or runs into another: a label near an edge is moved in from it, and one that would touch a label already placed takes the next row.
 * @param labels - The labels, in the order of their pixels.
 * @param width - The width of the drawing in pixels.
 * @param characterWidth - The width in pixels to allow for each character.
 * @returns A place for each label, in the labels' order.
 */
export function placeLabels(
  labels: readonly AxisLabel[],
  width: number,
  characterWidth: number,
): PlacedLabel[] {
  /** The right end of the last label of each row. */
  const ends: number[] = [];

  return labels.map(({ at, text }) => {
    const half = (text.length * characterWidth) / 2;
    const centre = Math.max(half, Math.min(at, width - half));
    const free = ends.findIndex((end) => end + LABEL_SPACING <= centre - half);
    const row = free === -1 ? ends.length : free;
    ends[row] = centre + half;

    return { centre, row };
  });
}

/** The two things a name in an experiment's results may be: a parameter the search chose, or a metric the run measured. */
export type ResultMeaning = "chosen" | "measured";

/**
 * What to call a parameter or a metric among an experiment's results: its name, with what it is when a model gives a parameter and a metric the same name.
 * @param name - The name of the parameter or metric.
 * @param meaning - Which of the two it is.
 * @param others - The names of the other kind.
 * @returns The text to show.
 */
export function resultName(
  name: string,
  meaning: ResultMeaning,
  others: readonly string[],
): string {
  return others.includes(name) ? `${name} (${meaning})` : name;
}
