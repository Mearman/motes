import { Group, NativeSelect, Table, Text } from "@mantine/core";
import { useState } from "react";
import type { ReactElement } from "react";
import type { CandidateSummary, ObjectiveSpec, ParameterSpec } from "@mearman/motes-wasm";
import {
  convergence,
  formatNumber,
  formatValue,
  linearScale,
  metricValue,
  parallelView,
  paretoPlane,
  placeLabels,
} from "../chart-data.ts";
import type { ParallelAxis, PlacedLabel, Point } from "../chart-data.ts";
import { Axes, Figure, HorizontalGrid } from "./chart-frame.tsx";
import type { Drawing } from "./chart-frame.tsx";
import {
  AXIS_TITLE_GAP,
  BOTTOM,
  CHARACTER_WIDTH,
  LABEL_GAP,
  LINE_HEIGHT,
  PLOT_HEIGHT,
  standardPlot,
  TICK_LABEL_DROP,
  TOP,
} from "./chart-layout.ts";
import {
  axisLine,
  chartLegend,
  chartText,
  convergenceArea,
  dominatedMark,
  legendItem,
  mark as markStyle,
  parallelLine,
  seriesLine,
} from "./experiments.css.ts";

/** Room a chart of parallel axes keeps left of the first axis and right of the last for their labels. */
const PARALLEL_INSET = 40;
/** The radius of a candidate's mark. */
const MARK = 5;
/** How far a parallel-coordinates axis label sits above the plot. */
const AXIS_LABEL_RISE = 4;
const LEGEND_SVG = 14;
const LEGEND_HALF = LEGEND_SVG / 2;
const LEGEND_SWATCH_W = 20;

/** The sentence that says how each candidate's values were made, empty when each is its only run's. */
function madeNote(made: string | undefined): string {
  return made === undefined ? "" : ` A candidate's value is ${made}.`;
}

/**
 * The value a candidate is judged by for an objective, for a table cell.
 * @param candidate - The candidate.
 * @param objective - The objective.
 * @param index - Its place among the objectives.
 * @returns The value in the metric's units, or a dash when it has none.
 */
function judgedText(candidate: CandidateSummary, objective: ObjectiveSpec, index: number): string {
  const value = candidate.objectives[index];

  return value === undefined ? "-" : formatNumber(metricValue(objective, value));
}

/** The height the rows of labels after the first take. */
function extraHeight(places: readonly PlacedLabel[]): number {
  return Math.max(0, ...places.map((place) => place.row)) * LINE_HEIGHT;
}

/** The labels of a line of axes at the places found for them, the first row at `y` and the others below it, or above it when they rise. */
function LabelRows(props: {
  readonly labels: readonly string[];
  readonly places: readonly PlacedLabel[];
  readonly y: number;
  readonly rise?: boolean;
}): ReactElement {
  const { labels, places, rise = false, y } = props;

  return (
    <g className={chartText}>
      {places.map(({ centre, row }, index) => (
        <text
          key={`${String(row)}/${String(centre)}`}
          textAnchor="middle"
          x={centre}
          y={y + (rise ? -row : row) * LINE_HEIGHT}
        >
          {labels[index]}
        </text>
      ))}
    </g>
  );
}

/** The properties every candidate chart shares. */
interface CandidateChartProps {
  readonly candidates: readonly CandidateSummary[];
  readonly objectives: readonly ObjectiveSpec[];
  /** How a candidate's values are made from its runs, as `madeFrom` says it, or undefined when it has one run. */
  readonly made: string | undefined;
  /** The link that opens the run that shows a candidate in the viewer, once known. */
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
  const { candidates, made, objectives, replicates } = props;
  const [objective] = objectives;
  if (objective === undefined) {
    return (
      <Text c="dimmed" size="sm">
        No objective is chosen.
      </Text>
    );
  }
  const points = convergence(candidates, objective, replicates);
  const [firstPoint] = points;
  const lastPoint = points.at(-1);
  if (firstPoint === undefined || lastPoint === undefined) {
    return (
      <Text c="dimmed" size="sm">
        The convergence chart appears once a feasible candidate has all its runs.
      </Text>
    );
  }
  const spent = candidates.length * replicates;
  const draw = (width: number): Drawing => {
    const plot = standardPlot(width);
    const x = linearScale([0, spent], [plot.left, plot.right]);
    const y = linearScale(
      points.map((point) => point.y),
      [plot.bottom, plot.top],
    );
    const path = points
      .map((point, index): string => {
        const previous: Point | undefined = points[index - 1];
        const step =
          previous === undefined ? "" : `L${String(x.at(point.x))},${String(y.at(previous.y))} `;

        return `${index === 0 ? "M" : step + "L"}${String(x.at(point.x))},${String(y.at(point.y))}`;
      })
      .join(" ");
    const areaPath = `${path} L${String(x.at(lastPoint.x))},${String(plot.bottom)} L${String(x.at(firstPoint.x))},${String(plot.bottom)} Z`;

    return {
      drawn: (
        <>
          <HorizontalGrid plot={plot} />
          <Axes
            plot={plot}
            x={{ high: x.high, low: x.low, title: "model runs" }}
            y={{ high: y.high, low: y.low, title: `best ${objective.name}` }}
          />
          <path className={convergenceArea} d={areaPath} />
          <path className={seriesLine} d={path} />
          {points.map((point) => (
            <circle
              className={markStyle}
              cx={x.at(point.x)}
              cy={y.at(point.y)}
              key={point.x}
              r={MARK / 2}
            >
              <title>{`after ${String(point.x)} runs: ${formatNumber(point.y)}`}</title>
            </circle>
          ))}
        </>
      ),
      plot,
    };
  };

  return (
    <Figure
      marks="picture"
      description={`The best ${objective.name} found so far (${objective.direction === "minimise" ? "lower" : "higher"} is better) against the model runs spent: a step down or up marks each improvement.${madeNote(made)}`}
      table={
        <Table highlightOnHover striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Runs spent</Table.Th>
              <Table.Th scope="col">Best {objective.name}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {points.map((point) => (
              <Table.Tr key={point.x}>
                <Table.Td>{point.x}</Table.Td>
                <Table.Td>{formatNumber(point.y)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      }
      title="Convergence"
    >
      {draw}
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
  const { candidates, made, objectives, space } = props;
  const chart = parallelView(candidates, space, objectives);
  const ordered = [
    ...chart.lines.filter((line) => !line.front),
    ...chart.lines.filter((line) => line.front),
  ];

  const draw = (width: number): Drawing => {
    const right = width - PARALLEL_INSET;
    const gap = (right - PARALLEL_INSET) / Math.max(1, chart.axes.length - 1);
    const xOf = (index: number): number => PARALLEL_INSET + index * gap;
    const place = (textOf: (axis: ParallelAxis) => string): PlacedLabel[] =>
      placeLabels(
        chart.axes.map((axis, index) => ({ at: xOf(index), text: textOf(axis) })),
        width,
        CHARACTER_WIDTH,
      );
    const highs = place((axis) => axis.high);
    const lows = place((axis) => axis.low);
    const names = place((axis) => axis.label);
    const top = TOP + extraHeight(highs);
    const bottom = top + PLOT_HEIGHT;
    const nameTop = bottom + AXIS_TITLE_GAP + LABEL_GAP + extraHeight(lows);
    const yOf = (position: number): number => bottom - position * (bottom - top);

    return {
      drawn: (
        <>
          {chart.axes.map((axis, index) => (
            <line
              className={axisLine}
              key={axis.label}
              x1={xOf(index)}
              x2={xOf(index)}
              y1={top}
              y2={bottom}
            />
          ))}
          <LabelRows
            labels={chart.axes.map((axis) => axis.high)}
            places={highs}
            rise
            y={top - AXIS_LABEL_RISE}
          />
          <LabelRows
            labels={chart.axes.map((axis) => axis.low)}
            places={lows}
            y={bottom + TICK_LABEL_DROP}
          />
          <LabelRows labels={chart.axes.map((axis) => axis.label)} places={names} y={nameTop} />
          {ordered.map((line) => {
            const points = line.positions
              .map((position, index) =>
                Number.isFinite(position) ? `${String(xOf(index))},${String(yOf(position))}` : "",
              )
              .filter((point) => point !== "")
              .join(" ");

            return (
              <polyline
                className={parallelLine}
                data-front={line.front ? "" : undefined}
                data-infeasible={line.feasible ? undefined : ""}
                key={line.id}
                points={points}
              >
                <title>{`candidate ${String(line.id)}${line.front ? ", on the Pareto front" : ""}${line.feasible ? "" : ", breaks a bound"}`}</title>
              </polyline>
            );
          })}
        </>
      ),
      height: bottom + BOTTOM + extraHeight(lows) + extraHeight(names),
      plot: { bottom, left: PARALLEL_INSET, right, top },
    };
  };

  return (
    <Figure
      marks="picture"
      description={`Each candidate is a line through its value on every axis: the varied parameters over their declared ranges, then the objectives over the values found. Pareto-front candidates are thick solid lines, others thin, and candidates that break a bound are dashed and stop at the parameters.${madeNote(made)}`}
      legend={
        <div className={chartLegend}>
          <span className={legendItem}>
            <svg
              aria-hidden
              height={LEGEND_SVG}
              viewBox={`0 0 ${String(LEGEND_SWATCH_W)} ${String(LEGEND_SVG)}`}
              width={LEGEND_SWATCH_W}
            >
              <line
                className={parallelLine}
                data-front=""
                x1={0}
                x2={LEGEND_SWATCH_W}
                y1={LEGEND_HALF}
                y2={LEGEND_HALF}
              />
            </svg>
            Pareto front
          </span>
          <span className={legendItem}>
            <svg
              aria-hidden
              height={LEGEND_SVG}
              viewBox={`0 0 ${String(LEGEND_SWATCH_W)} ${String(LEGEND_SVG)}`}
              width={LEGEND_SWATCH_W}
            >
              <line
                className={parallelLine}
                x1={0}
                x2={LEGEND_SWATCH_W}
                y1={LEGEND_HALF}
                y2={LEGEND_HALF}
              />
            </svg>
            Other feasible
          </span>
          <span className={legendItem}>
            <svg
              aria-hidden
              height={LEGEND_SVG}
              viewBox={`0 0 ${String(LEGEND_SWATCH_W)} ${String(LEGEND_SVG)}`}
              width={LEGEND_SWATCH_W}
            >
              <line
                className={parallelLine}
                data-infeasible=""
                x1={0}
                x2={LEGEND_SWATCH_W}
                y1={LEGEND_HALF}
                y2={LEGEND_HALF}
              />
            </svg>
            Breaks a bound
          </span>
        </div>
      }
      table={
        <Table highlightOnHover striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Candidate</Table.Th>
              {chart.axes.map((axis) => (
                <Table.Th key={axis.label} scope="col">
                  {axis.label}
                </Table.Th>
              ))}
              <Table.Th scope="col">Pareto front</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {candidates.map((candidate) => (
              <Table.Tr key={candidate.candidate.id}>
                <Table.Td>{candidate.candidate.id}</Table.Td>
                {Object.keys(space).map((name) => (
                  <Table.Td key={name}>{formatValue(candidate.candidate.values[name])}</Table.Td>
                ))}
                {objectives.map((objective, index) => (
                  <Table.Td key={objective.name}>
                    {candidate.feasible
                      ? judgedText(candidate, objective, index)
                      : "breaks a bound"}
                  </Table.Td>
                ))}
                <Table.Td>{candidate.rank === 0 ? "yes" : "no"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      }
      title="Parallel coordinates"
    >
      {draw}
    </Figure>
  );
}

/**
 * The feasible candidates in the plane of two objectives with the Pareto front traced; each front point is a link to its run, reachable by keyboard, and front points are diamonds while the others are hollow circles.
 * @param props - The candidates, objectives and links.
 * @returns The chart with a choice of the two objectives when there are more than two.
 */
export function ParetoChart(props: CandidateChartProps): ReactElement {
  const { candidates, linkOf, made, objectives } = props;
  const [pair, setPair] = useState<readonly [number, number]>([0, 1]);
  const across = objectives[pair[0]];
  const up = objectives[pair[1]];
  if (across === undefined || up === undefined) {
    return (
      <Text c="dimmed" size="sm">
        A Pareto front needs two or more objectives.
      </Text>
    );
  }
  const plane = paretoPlane(candidates, objectives, pair);
  const choose = (axis: 0 | 1, value: string): void => {
    const next: [number, number] = [pair[0], pair[1]];
    next[axis] = Number(value);
    setPair(next);
  };
  const picker =
    objectives.length > 2 ? (
      <Group gap="sm">
        <NativeSelect
          label="Across"
          onChange={(event) => {
            choose(0, event.target.value);
          }}
          size="xs"
          value={pair[0]}
        >
          {objectives.map((objective, index) => (
            <option key={objective.name} value={index}>
              {objective.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          label="Up"
          onChange={(event) => {
            choose(1, event.target.value);
          }}
          size="xs"
          value={pair[1]}
        >
          {objectives.map((objective, index) => (
            <option key={objective.name} value={index}>
              {objective.name}
            </option>
          ))}
        </NativeSelect>
      </Group>
    ) : undefined;
  const diamond = (cx: number, cy: number): string =>
    `${String(cx)},${String(cy - MARK)} ${String(cx + MARK)},${String(cy)} ${String(cx)},${String(cy + MARK)} ${String(cx - MARK)},${String(cy)}`;

  const draw = (width: number): Drawing => {
    const plot = standardPlot(width);
    const x = linearScale(
      plane.points.map((point) => point.x),
      [plot.left, plot.right],
    );
    const y = linearScale(
      plane.points.map((point) => point.y),
      [plot.bottom, plot.top],
    );

    return {
      drawn: (
        <>
          <HorizontalGrid plot={plot} />
          <Axes
            plot={plot}
            x={{ high: x.high, low: x.low, title: across.name }}
            y={{ high: y.high, low: y.low, title: up.name }}
          />
          <polyline
            className={seriesLine}
            points={plane.front
              .map((point) => `${String(x.at(point.x))},${String(y.at(point.y))}`)
              .join(" ")}
          />
          {plane.points
            .filter((point) => point.rank !== 0)
            .map((point) => (
              <circle
                className={dominatedMark}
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
              <polygon className={markStyle} points={diamond(x.at(point.x), y.at(point.y))} />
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
        </>
      ),
      plot,
    };
  };

  return (
    <Figure
      marks="links"
      controls={picker}
      description={`Feasible candidates by ${across.name} (${across.direction}) across and ${up.name} (${up.direction}) up. Pareto-front candidates, which no other candidate beats on every objective, are filled diamonds joined by a line and link to their run; the others are hollow circles.${madeNote(made)}`}
      legend={
        <div className={chartLegend}>
          <span className={legendItem}>
            <svg
              aria-hidden
              height={LEGEND_SVG}
              viewBox={`0 0 ${String(LEGEND_SVG)} ${String(LEGEND_SVG)}`}
              width={LEGEND_SVG}
            >
              <polygon className={markStyle} points={diamond(LEGEND_HALF, LEGEND_HALF)} />
            </svg>
            Pareto front (linked)
          </span>
          <span className={legendItem}>
            <svg
              aria-hidden
              height={LEGEND_SVG}
              viewBox={`0 0 ${String(LEGEND_SVG)} ${String(LEGEND_SVG)}`}
              width={LEGEND_SVG}
            >
              <circle className={dominatedMark} cx={LEGEND_HALF} cy={LEGEND_HALF} r={MARK - 1} />
            </svg>
            Dominated candidate
          </span>
        </div>
      }
      table={
        <Table highlightOnHover striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Candidate</Table.Th>
              <Table.Th scope="col">{across.name}</Table.Th>
              <Table.Th scope="col">{up.name}</Table.Th>
              <Table.Th scope="col">Pareto front</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {plane.points.map((point) => (
              <Table.Tr key={point.id}>
                <Table.Td>{point.id}</Table.Td>
                <Table.Td>{formatNumber(point.x)}</Table.Td>
                <Table.Td>{formatNumber(point.y)}</Table.Td>
                <Table.Td>{point.rank === 0 ? "yes" : "no"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      }
      title="Pareto front"
    >
      {draw}
    </Figure>
  );
}
