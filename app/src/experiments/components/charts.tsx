import { Accordion, Group, NativeSelect, Paper, Table, Text, Title } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import { useId, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  axisLine,
  bar as barStyle,
  chart as chartStyle,
  chartCard,
  chartGrid,
  chartGridLine,
  chartLegend,
  chartSvg,
  chartText,
  convergenceArea,
  dominatedMark,
  legendItem,
  mark as markStyle,
  parallelLine,
  plotFrame,
  seriesLine,
  whisker,
} from "./experiments.css.ts";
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
  placeLabels,
  sensitivityBars,
} from "../chart-data.ts";
import type { BarGroup, ParallelAxis, PlacedLabel, Point } from "../chart-data.ts";
import { scrollRegion } from "../../components/scroll-region.ts";

/** The width a chart is drawn at until its card is measured. */
const UNMEASURED_WIDTH = 640;
/** The height of a plot, in pixels, unless its rows need more. */
const PLOT_HEIGHT = 240;
/** Room for the axis labels left, right, above and below the plot. */
const LEFT = 64;
const RIGHT = 16;
const TOP = 16;
const BOTTOM = 44;
/** Room a chart of parallel axes keeps left of the first axis and right of the last for their labels. */
const PARALLEL_INSET = 40;
/** The width to allow for a character of a label and the height for a line of them, in pixels: wider and taller than the label's type draws in any engine's font. */
const CHARACTER_WIDTH = 8;
const LINE_HEIGHT = 18;
/** Room a bar chart keeps right for the value written after a bar. */
const VALUE_ROOM = 56;
/** The least height of a bar's own part of its row. */
const MIN_BAR_ROW = 20;
/** Cap bar thickness so a 1-parameter sensitivity chart never draws an oversized block. */
const MAX_BAR_HEIGHT = 36;
const BAR_FILL_RATIO = 0.52;
const BAR_RADIUS = 3;
/** The radius of a candidate's mark. */
const MARK = 5;
/** Gridline fractions across the plot interior. */
const QUARTER = 0.25;
const HALF = 0.5;
const THREE_QUARTERS = 0.75;
const GRID_FRACTIONS: readonly number[] = [QUARTER, HALF, THREE_QUARTERS];
/** The lowest a label sits below the plot, and the gap between a label and its mark. */
const LABEL_GAP = 6;
const AXIS_TITLE_GAP = 32;
/** How far below the plot the end labels of an axis sit. */
const TICK_LABEL_DROP = 18;
/** How far a parallel-coordinates axis label sits above the plot. */
const AXIS_LABEL_RISE = 4;
const LEGEND_SVG = 14;
const LEGEND_HALF = LEGEND_SVG / 2;
const LEGEND_SWATCH_W = 20;

/** Where a chart's plot lies in its drawing, in pixels. */
interface Plot {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** The plot of a chart whose vertical axis is labelled on its left, in a drawing of a width. */
function standardPlot(width: number): Plot {
  return { bottom: TOP + PLOT_HEIGHT, left: LEFT, right: width - RIGHT, top: TOP };
}

/** What a chart draws in its card: its plot, the drawing's height, and the marks over the plot. */
interface Drawing {
  readonly plot: Plot;
  /** The height of the whole drawing; the plot and the labels of one row under it when absent. */
  readonly height?: number;
  readonly drawn: ReactNode;
}

/** A chart wrapped in a crisp bordered card, with optional controls/legend and an accessible data table behind a disclosure. */
function Figure(props: {
  readonly title: string;
  readonly description: string;
  /** What the drawing's marks are: a picture, read as one image, or marks that link to runs, which an image cannot hold, so the drawing is a group whose links are reached in turn. */
  readonly marks: "picture" | "links";
  readonly controls?: ReactNode;
  readonly legend?: ReactNode;
  readonly table: ReactNode;
  /** Draws the chart at a width in pixels, that of its card, so its text is the same size on every page. */
  readonly children: (width: number) => Drawing;
}): ReactElement {
  const { children, controls, description, legend, marks, table, title } = props;
  const titleId = useId();
  const descriptionId = useId();
  const { ref, width: measured } = useElementSize<HTMLDivElement>();
  const width = measured === 0 ? UNMEASURED_WIDTH : measured;
  const { drawn, plot, height = plot.bottom + BOTTOM } = children(width);

  return (
    <Paper className={chartCard} radius="md" withBorder>
      <figure className={chartStyle}>
        <figcaption>
          <Title id={titleId} order={3} size="h6">
            {title}
          </Title>
          <Text c="dimmed" id={descriptionId} size="xs">
            {description}
          </Text>
        </figcaption>
        {controls}
        <div ref={ref}>
          <svg
            aria-describedby={descriptionId}
            aria-labelledby={titleId}
            className={chartSvg}
            height={height}
            role={marks === "links" ? "group" : "img"}
            viewBox={`0 0 ${String(width)} ${String(height)}`}
          >
            <rect
              className={plotFrame}
              height={plot.bottom - plot.top}
              width={plot.right - plot.left}
              x={plot.left}
              y={plot.top}
            />
            {drawn}
          </svg>
        </div>
        {legend}
        <Accordion chevronPosition="left" variant="default">
          <Accordion.Item value="table">
            <Accordion.Control>The numbers as a table</Accordion.Control>
            <Accordion.Panel>
              <Table.ScrollContainer
                minWidth={0}
                scrollAreaProps={{ viewportProps: scrollRegion(`${title} as a table`) }}
              >
                {table}
              </Table.ScrollContainer>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </figure>
    </Paper>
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
  readonly plot: Plot;
  readonly x: { readonly low: number; readonly high: number; readonly title: string };
  /** Absent for a chart whose rows are labelled instead, such as a bar chart. */
  readonly y?: { readonly low: number; readonly high: number; readonly title: string };
  /** Where the horizontal axis ends, when not the plot's right edge. */
  readonly right?: number;
}): ReactElement {
  const { plot, right = plot.right, x, y } = props;
  const { bottom, left, top } = plot;

  return (
    <g className={chartText}>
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
          <text textAnchor="end" x={left - LABEL_GAP} y={bottom}>
            {formatNumber(y.low)}
          </text>
          <text dominantBaseline="hanging" textAnchor="end" x={left - LABEL_GAP} y={top}>
            {formatNumber(y.high)}
          </text>
          <text
            textAnchor="middle"
            transform={`rotate(-90 ${String(LABEL_GAP * 2)} ${String((top + bottom) / 2)})`}
            x={LABEL_GAP * 2}
            y={(top + bottom) / 2}
          >
            {y.title}
          </text>
        </>
      )}
    </g>
  );
}

/** Subtle dashed horizontal gridlines inside an x/y plot area. */
function HorizontalGrid(props: { readonly plot: Plot }): ReactElement {
  const { bottom, left, right, top } = props.plot;

  return (
    <g aria-hidden>
      {GRID_FRACTIONS.map((fraction) => {
        const y = top + (bottom - top) * fraction;

        return <line className={chartGridLine} key={fraction} x1={left} x2={right} y1={y} y2={y} />;
      })}
    </g>
  );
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
      description={`The best ${objective.name} found so far (${objective.direction === "minimise" ? "lower" : "higher"} is better) against the model runs spent: a step down or up marks each improvement.`}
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
  const { candidates, objectives, space } = props;
  const chart = parallelView(candidates, space, objectives);
  const ordered = [
    ...chart.lines.filter((line) => !line.front),
    ...chart.lines.filter((line) => line.front),
  ];

  const draw = (width: number): Drawing => {
    const left = PARALLEL_INSET;
    const right = width - PARALLEL_INSET;
    const gap = (right - left) / Math.max(1, chart.axes.length - 1);
    const xOf = (index: number): number => left + index * gap;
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
      plot: { bottom, left, right, top },
    };
  };

  return (
    <Figure
      marks="picture"
      description="Each candidate is a line through its value on every axis: the varied parameters over their declared ranges, then the objectives over the values found. Pareto-front candidates are thick solid lines, others thin, and candidates that break a bound are dashed and stop at the parameters."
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
                  <Table.Td key={name}>{String(candidate.candidate.values[name])}</Table.Td>
                ))}
                {objectives.map((objective) => (
                  <Table.Td key={objective.name}>
                    {candidate.feasible ? metricText(candidate, objective.name) : "breaks a bound"}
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
  const { candidates, linkOf, objectives } = props;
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
      description={`Feasible candidates by ${across.name} (${across.direction}) across and ${up.name} (${up.direction}) up. Pareto-front candidates, which no other candidate beats on every objective, are filled diamonds joined by a line and link to their run; the others are hollow circles.`}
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

function BarChart(props: { readonly group: BarGroup }): ReactElement {
  const { group } = props;
  const values = group.bars.flatMap((bar) =>
    bar.interval === undefined ? [0, bar.value] : [0, bar.value, ...bar.interval],
  );
  const nameRoom =
    Math.max(...group.bars.map((bar) => bar.label.length)) * CHARACTER_WIDTH + LABEL_GAP * 2;
  const draw = (width: number): Drawing => {
    // Names beside the bars would leave them too short to compare in a narrow card, so there each name goes above its bar.
    const above = nameRoom > width / 2;
    const left = above ? RIGHT : nameRoom;
    const nameHeight = above ? LINE_HEIGHT : 0;
    const rowHeight = Math.max(PLOT_HEIGHT / group.bars.length, nameHeight + MIN_BAR_ROW);
    const plot: Plot = {
      bottom: TOP + rowHeight * group.bars.length,
      left,
      right: width - RIGHT,
      top: TOP,
    };
    const barRight = plot.right - VALUE_ROOM;
    const barHeight = Math.min(MAX_BAR_HEIGHT, (rowHeight - nameHeight) * BAR_FILL_RATIO);
    const x = linearScale(values, [left, barRight]);

    return {
      drawn: (
        <>
          <g aria-hidden>
            {GRID_FRACTIONS.map((fraction) => {
              const lineX = left + (barRight - left) * fraction;

              return (
                <line
                  className={chartGridLine}
                  key={fraction}
                  x1={lineX}
                  x2={lineX}
                  y1={plot.top}
                  y2={plot.bottom}
                />
              );
            })}
          </g>
          <Axes plot={plot} right={barRight} x={{ high: x.high, low: x.low, title: group.title }} />
          {group.bars.map((bar, index) => {
            const top = plot.top + index * rowHeight;
            const middle = top + (nameHeight + rowHeight) / 2;

            return (
              <g key={bar.label}>
                <rect
                  className={barStyle}
                  height={barHeight}
                  rx={BAR_RADIUS}
                  width={Math.abs(x.at(bar.value) - x.at(0))}
                  x={Math.min(x.at(0), x.at(bar.value))}
                  y={middle - barHeight / 2}
                />
                {bar.interval === undefined ? undefined : (
                  <line
                    className={whisker}
                    x1={x.at(bar.interval[0])}
                    x2={x.at(bar.interval[1])}
                    y1={middle}
                    y2={middle}
                  />
                )}
                <text
                  className={chartText}
                  dominantBaseline="middle"
                  textAnchor={above ? "start" : "end"}
                  x={above ? left + LABEL_GAP : left - LABEL_GAP}
                  y={above ? top + nameHeight / 2 + BAR_RADIUS : middle}
                >
                  {bar.label}
                </text>
                <text
                  className={chartText}
                  dominantBaseline="middle"
                  x={Math.max(x.at(0), x.at(bar.value)) + LABEL_GAP}
                  y={middle}
                >
                  {formatNumber(bar.value)}
                </text>
              </g>
            );
          })}
        </>
      ),
      plot,
    };
  };

  return (
    <Figure
      marks="picture"
      description={`${group.title} of each varied parameter${group.bars.some((bar) => bar.interval !== undefined) ? ", with a whisker for its bootstrap interval" : ""}; the value is also written at the end of each bar.`}
      table={
        <Table highlightOnHover striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Parameter</Table.Th>
              <Table.Th scope="col">{group.title}</Table.Th>
              <Table.Th scope="col">Interval</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {group.bars.map((bar) => (
              <Table.Tr key={bar.label}>
                <Table.Td>{bar.label}</Table.Td>
                <Table.Td>{formatNumber(bar.value)}</Table.Td>
                <Table.Td>
                  {bar.interval === undefined
                    ? "-"
                    : `${formatNumber(bar.interval[0])} to ${formatNumber(bar.interval[1])}`}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      }
      title={group.title}
    >
      {draw}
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
    <div className={chartGrid}>
      {sensitivityBars(outcome).map((group) => (
        <BarChart group={group} key={group.title} />
      ))}
    </div>
  );
}
