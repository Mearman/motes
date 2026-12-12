import { useId, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type {
  AnalysisOutcome,
  CandidateSummary,
  ObjectiveSpec,
  ParameterSpec,
} from "@mearman/motes-wasm";
import {
  convergence,
  formatNumber,
  linearScale,
  parallelView,
  paretoPlane,
  sensitivityBars,
} from "../chart-data.ts";
import type { BarGroup, Point } from "../chart-data.ts";

/** The drawing box every chart shares, in SVG units; the SVG scales to its container. */
const WIDTH = 640;
const HEIGHT = 300;
/** Room for the axis labels left, right, above and below the plot. */
const LEFT = 64;
const RIGHT = 16;
const TOP = 16;
const BOTTOM = 44;
/** Room a bar chart keeps left for parameter names and right for the value written after a bar. */
const BAR_LEFT = 160;
const VALUE_ROOM = 56;
/** The radius of a candidate's mark. */
const MARK = 5;
/** The lowest a label sits below the plot, and the gap between a label and its mark. */
const LABEL_GAP = 6;
const AXIS_TITLE_GAP = 32;
/** How far below the plot the end labels of an axis sit. */
const TICK_LABEL_DROP = 18;
/** How far a parallel-coordinates axis label sits above the plot. */
const AXIS_LABEL_RISE = 4;

/** A chart with a heading, a description for assistive technology and a table of the same numbers behind a disclosure. */
function Figure(props: {
  readonly title: string;
  readonly description: string;
  readonly table: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const { children, description, table, title } = props;
  const titleId = useId();
  const descriptionId = useId();

  return (
    <figure className="chart">
      <figcaption>
        <h3 id={titleId}>{title}</h3>
        <p className="hint" id={descriptionId}>
          {description}
        </p>
      </figcaption>
      <svg
        aria-describedby={descriptionId}
        aria-labelledby={titleId}
        className="chart-svg"
        role="img"
        viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
      >
        <rect
          className="plot-frame"
          height={HEIGHT - TOP - BOTTOM}
          width={WIDTH - LEFT - RIGHT}
          x={LEFT}
          y={TOP}
        />
        {children}
      </svg>
      <details className="chart-data">
        <summary>The numbers as a table</summary>
        {table}
      </details>
    </figure>
  );
}

/**
 * A candidate's averaged metric for a table cell.
 * @param candidate - The candidate.
 * @param name - The metric.
 * @returns The value, or a dash when the model reports no such metric.
 */
export function metricText(candidate: CandidateSummary, name: string): string {
  const value = candidate.metrics[name];

  return value === undefined ? "-" : formatNumber(value);
}

/** The labels of a chart's axes: the two ends of each and the titles. */
function Axes(props: {
  readonly x: { readonly low: number; readonly high: number; readonly title: string };
  /** Absent for a chart whose rows are labelled instead, such as a bar chart. */
  readonly y?: { readonly low: number; readonly high: number; readonly title: string };
  /** Where the horizontal axis starts and ends, when not the plot's edges. */
  readonly left?: number;
  readonly right?: number;
}): ReactElement {
  const { left = LEFT, right = WIDTH - RIGHT, x, y } = props;
  const bottom = HEIGHT - BOTTOM;

  return (
    <g className="axis-labels">
      <text textAnchor="start" x={left} y={bottom + TICK_LABEL_DROP}>
        {formatNumber(x.low)}
      </text>
      <text textAnchor="end" x={right} y={bottom + TICK_LABEL_DROP}>
        {formatNumber(x.high)}
      </text>
      <text textAnchor="middle" x={(left + right) / 2} y={bottom + AXIS_TITLE_GAP + LABEL_GAP}>
        {x.title}
      </text>
      {y === undefined ? undefined : (
        <>
          <text textAnchor="end" x={LEFT - LABEL_GAP} y={bottom}>
            {formatNumber(y.low)}
          </text>
          <text dominantBaseline="hanging" textAnchor="end" x={LEFT - LABEL_GAP} y={TOP}>
            {formatNumber(y.high)}
          </text>
          <text
            textAnchor="middle"
            transform={`rotate(-90 ${String(LABEL_GAP * 2)} ${String((TOP + bottom) / 2)})`}
            x={LABEL_GAP * 2}
            y={(TOP + bottom) / 2}
          >
            {y.title}
          </text>
        </>
      )}
    </g>
  );
}

/** The properties every candidate chart shares. */
interface CandidateChartProps {
  readonly candidates: readonly CandidateSummary[];
  readonly objectives: readonly ObjectiveSpec[];
  /** The link that opens a candidate's first run in the viewer, once known. */
  readonly linkOf: (id: number) => string | undefined;
}

/**
 * The best value of the first objective found against the model runs spent.
 * @param props - The candidates, objectives, replicates and links.
 * @returns The chart, or a note while there is nothing to draw.
 */
export function ConvergenceChart(
  props: CandidateChartProps & { readonly replicates: number },
): ReactElement {
  const { candidates, objectives, replicates } = props;
  const [objective] = objectives;
  if (objective === undefined) {
    return <p className="hint">No objective is chosen.</p>;
  }
  const points = convergence(candidates, objective, replicates);
  if (points.length === 0) {
    return (
      <p className="hint">
        The convergence chart appears once a feasible candidate has all its runs.
      </p>
    );
  }
  const spent = candidates.length * replicates;
  const x = linearScale([0, spent], [LEFT, WIDTH - RIGHT]);
  const y = linearScale(
    points.map((point) => point.y),
    [HEIGHT - BOTTOM, TOP],
  );
  const path = points
    .map((point, index): string => {
      const previous: Point | undefined = points[index - 1];
      const step =
        previous === undefined ? "" : `L${String(x.at(point.x))},${String(y.at(previous.y))} `;

      return `${index === 0 ? "M" : step + "L"}${String(x.at(point.x))},${String(y.at(point.y))}`;
    })
    .join(" ");

  return (
    <Figure
      description={`The best ${objective.name} found so far (${objective.direction === "minimise" ? "lower" : "higher"} is better) against the model runs spent: a step down or up marks each improvement.`}
      table={
        <table>
          <thead>
            <tr>
              <th scope="col">Runs spent</th>
              <th scope="col">Best {objective.name}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.x}>
                <td>{point.x}</td>
                <td>{formatNumber(point.y)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      title="Convergence"
    >
      <Axes
        x={{ high: x.high, low: x.low, title: "model runs" }}
        y={{ high: y.high, low: y.low, title: `best ${objective.name}` }}
      />
      <path className="series-line" d={path} />
      {points.map((point) => (
        <circle
          className="series-mark"
          cx={x.at(point.x)}
          cy={y.at(point.y)}
          key={point.x}
          r={MARK / 2}
        >
          <title>{`after ${String(point.x)} runs: ${formatNumber(point.y)}`}</title>
        </circle>
      ))}
    </Figure>
  );
}

/**
 * Every candidate as a line across its parameters and objectives, each axis scaled to its range (log scale for a log parameter); the Pareto front drawn solid and thick, the rest thin, infeasible candidates dashed.
 * @param props - The candidates, objectives, the varied parameters' declarations and links.
 * @returns The chart.
 */
export function ParallelChart(
  props: CandidateChartProps & { readonly space: Readonly<Record<string, ParameterSpec>> },
): ReactElement {
  const { candidates, objectives, space } = props;
  const chart = parallelView(candidates, space, objectives);
  const gap = (WIDTH - LEFT - RIGHT) / Math.max(1, chart.axes.length - 1);
  const xOf = (index: number): number => LEFT + index * gap;
  const yOf = (position: number): number => HEIGHT - BOTTOM - position * (HEIGHT - TOP - BOTTOM);
  const ordered = [
    ...chart.lines.filter((line) => !line.front),
    ...chart.lines.filter((line) => line.front),
  ];

  return (
    <Figure
      description="Each candidate is a line through its value on every axis: the varied parameters over their declared ranges, then the objectives over the values found. Pareto-front candidates are thick solid lines, others thin, and candidates that break a bound are dashed and stop at the parameters."
      table={
        <table>
          <thead>
            <tr>
              <th scope="col">Candidate</th>
              {chart.axes.map((axis) => (
                <th key={axis.name} scope="col">
                  {axis.label}
                </th>
              ))}
              <th scope="col">Pareto front</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((candidate) => (
              <tr key={candidate.candidate.id}>
                <td>{candidate.candidate.id}</td>
                {Object.keys(space).map((name) => (
                  <td key={name}>{String(candidate.candidate.values[name])}</td>
                ))}
                {objectives.map((objective) => (
                  <td key={objective.name}>
                    {candidate.feasible ? metricText(candidate, objective.name) : "breaks a bound"}
                  </td>
                ))}
                <td>{candidate.rank === 0 ? "yes" : "no"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      title="Parallel coordinates"
    >
      {chart.axes.map((axis, index) => (
        <g className="axis-labels" key={axis.name}>
          <line
            className="axis-line"
            x1={xOf(index)}
            x2={xOf(index)}
            y1={TOP}
            y2={HEIGHT - BOTTOM}
          />
          <text textAnchor="middle" x={xOf(index)} y={HEIGHT - BOTTOM + TICK_LABEL_DROP}>
            {axis.low}
          </text>
          <text textAnchor="middle" x={xOf(index)} y={TOP - AXIS_LABEL_RISE}>
            {axis.high}
          </text>
          <text textAnchor="middle" x={xOf(index)} y={HEIGHT - BOTTOM + AXIS_TITLE_GAP + LABEL_GAP}>
            {axis.label}
          </text>
        </g>
      ))}
      {ordered.map((line) => {
        const points = line.positions
          .map((position, index) =>
            Number.isFinite(position) ? `${String(xOf(index))},${String(yOf(position))}` : "",
          )
          .filter((point) => point !== "")
          .join(" ");
        let className = "parallel-line";
        if (line.front) {
          className += " front";
        }
        if (!line.feasible) {
          className += " infeasible";
        }

        return (
          <polyline className={className} key={line.id} points={points}>
            <title>{`candidate ${String(line.id)}${line.front ? ", on the Pareto front" : ""}${line.feasible ? "" : ", breaks a bound"}`}</title>
          </polyline>
        );
      })}
    </Figure>
  );
}

/**
 * The feasible candidates in the plane of two objectives with the Pareto front traced; each front point is a link to its run, reachable by keyboard, and front points are diamonds while the others are hollow circles.
 * @param props - The candidates, objectives and links.
 * @returns The chart with a choice of the two objectives when there are more than two.
 */
export function ParetoChart(props: CandidateChartProps): ReactElement {
  const { candidates, linkOf, objectives } = props;
  const [pair, setPair] = useState<readonly [number, number]>([0, 1]);
  const acrossId = useId();
  const upId = useId();
  const across = objectives[pair[0]];
  const up = objectives[pair[1]];
  if (across === undefined || up === undefined) {
    return <p className="hint">A Pareto front needs two or more objectives.</p>;
  }
  const plane = paretoPlane(candidates, objectives, pair);
  const x = linearScale(
    plane.points.map((point) => point.x),
    [LEFT, WIDTH - RIGHT],
  );
  const y = linearScale(
    plane.points.map((point) => point.y),
    [HEIGHT - BOTTOM, TOP],
  );
  const choose = (axis: 0 | 1, value: string): void => {
    const next: [number, number] = [pair[0], pair[1]];
    next[axis] = Number(value);
    setPair(next);
  };
  const picker =
    objectives.length > 2 ? (
      <div className="buttons">
        <label htmlFor={acrossId}>Across</label>
        <select
          id={acrossId}
          onChange={(event) => {
            choose(0, event.target.value);
          }}
          value={pair[0]}
        >
          {objectives.map((objective, index) => (
            <option key={objective.name} value={index}>
              {objective.name}
            </option>
          ))}
        </select>
        <label htmlFor={upId}>Up</label>
        <select
          id={upId}
          onChange={(event) => {
            choose(1, event.target.value);
          }}
          value={pair[1]}
        >
          {objectives.map((objective, index) => (
            <option key={objective.name} value={index}>
              {objective.name}
            </option>
          ))}
        </select>
      </div>
    ) : undefined;
  const diamond = (cx: number, cy: number): string =>
    `${String(cx)},${String(cy - MARK)} ${String(cx + MARK)},${String(cy)} ${String(cx)},${String(cy + MARK)} ${String(cx - MARK)},${String(cy)}`;

  return (
    <>
      {picker}
      <Figure
        description={`Feasible candidates by ${across.name} (${across.direction}) across and ${up.name} (${up.direction}) up. Pareto-front candidates, which no other candidate beats on every objective, are filled diamonds joined by a line and link to their run; the others are hollow circles.`}
        table={
          <table>
            <thead>
              <tr>
                <th scope="col">Candidate</th>
                <th scope="col">{across.name}</th>
                <th scope="col">{up.name}</th>
                <th scope="col">Pareto front</th>
              </tr>
            </thead>
            <tbody>
              {plane.points.map((point) => (
                <tr key={point.id}>
                  <td>{point.id}</td>
                  <td>{formatNumber(point.x)}</td>
                  <td>{formatNumber(point.y)}</td>
                  <td>{point.rank === 0 ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        }
        title="Pareto front"
      >
        <Axes
          x={{ high: x.high, low: x.low, title: across.name }}
          y={{ high: y.high, low: y.low, title: up.name }}
        />
        <polyline
          className="series-line"
          points={plane.front
            .map((point) => `${String(x.at(point.x))},${String(y.at(point.y))}`)
            .join(" ")}
        />
        {plane.points
          .filter((point) => point.rank !== 0)
          .map((point) => (
            <circle
              className="dominated-mark"
              cx={x.at(point.x)}
              cy={y.at(point.y)}
              key={point.id}
              r={MARK}
            >
              <title>{`candidate ${String(point.id)}: ${formatNumber(point.x)}, ${formatNumber(point.y)}`}</title>
            </circle>
          ))}
        {plane.front.map((point) => {
          const label = `candidate ${String(point.id)} on the front: ${across.name} ${formatNumber(point.x)}, ${up.name} ${formatNumber(point.y)}`;
          const mark = (
            <polygon className="front-mark" points={diamond(x.at(point.x), y.at(point.y))} />
          );
          const link = linkOf(point.id);

          return link === undefined ? (
            <g key={point.id}>
              <title>{label}</title>
              {mark}
            </g>
          ) : (
            <a aria-label={`Open ${label}`} href={link} key={point.id}>
              {mark}
            </a>
          );
        })}
      </Figure>
    </>
  );
}

function BarChart(props: { readonly group: BarGroup }): ReactElement {
  const { group } = props;
  const rowHeight = (HEIGHT - TOP - BOTTOM) / Math.max(1, group.bars.length);
  const values = group.bars.flatMap((bar) =>
    bar.interval === undefined ? [0, bar.value] : [0, bar.value, ...bar.interval],
  );
  const x = linearScale(values, [BAR_LEFT, WIDTH - RIGHT - VALUE_ROOM]);
  const half = rowHeight / 2;

  return (
    <Figure
      description={`${group.title} of each varied parameter${group.bars.some((bar) => bar.interval !== undefined) ? ", with a whisker for its bootstrap interval" : ""}; the value is also written at the end of each bar.`}
      table={
        <table>
          <thead>
            <tr>
              <th scope="col">Parameter</th>
              <th scope="col">{group.title}</th>
              <th scope="col">Interval</th>
            </tr>
          </thead>
          <tbody>
            {group.bars.map((bar) => (
              <tr key={bar.label}>
                <td>{bar.label}</td>
                <td>{formatNumber(bar.value)}</td>
                <td>
                  {bar.interval === undefined
                    ? "-"
                    : `${formatNumber(bar.interval[0])} to ${formatNumber(bar.interval[1])}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      title={group.title}
    >
      <Axes
        left={BAR_LEFT}
        right={WIDTH - RIGHT - VALUE_ROOM}
        x={{ high: x.high, low: x.low, title: group.title }}
      />
      {group.bars.map((bar, index) => {
        const top = TOP + index * rowHeight;
        const start = Math.min(x.at(0), x.at(bar.value));

        return (
          <g key={bar.label}>
            <rect
              className="bar"
              height={half}
              width={Math.abs(x.at(bar.value) - x.at(0))}
              x={start}
              y={top + half / 2}
            />
            {bar.interval === undefined ? undefined : (
              <line
                className="whisker"
                x1={x.at(bar.interval[0])}
                x2={x.at(bar.interval[1])}
                y1={top + half}
                y2={top + half}
              />
            )}
            <text
              className="axis-labels"
              dominantBaseline="middle"
              textAnchor="end"
              x={BAR_LEFT - LABEL_GAP}
              y={top + half}
            >
              {bar.label}
            </text>
            <text
              className="axis-labels"
              dominantBaseline="middle"
              x={Math.max(x.at(0), x.at(bar.value)) + LABEL_GAP}
              y={top + half}
            >
              {formatNumber(bar.value)}
            </text>
          </g>
        );
      })}
    </Figure>
  );
}

/** The properties of the sensitivity charts. */
interface SensitivityChartsProps {
  /** The analysis's outcome. */
  readonly outcome: AnalysisOutcome;
}

/**
 * The indices of a sensitivity analysis as bar charts: mu* and sigma for Morris, first-order and total-effect indices with intervals for Sobol.
 * @param props - The analysis's outcome.
 * @returns The charts.
 */
export function SensitivityCharts(props: SensitivityChartsProps): ReactElement {
  const { outcome } = props;

  return (
    <div className="chart-grid">
      {sensitivityBars(outcome).map((group) => (
        <BarChart group={group} key={group.title} />
      ))}
    </div>
  );
}
