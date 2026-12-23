import { Accordion, Paper, Table, Text, Title } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import { useId } from "react";
import type { ReactElement, ReactNode } from "react";
import { scrollRegion } from "../../components/scroll-region.ts";
import { formatNumber } from "../chart-data.ts";
import {
  AXIS_TITLE_GAP,
  BOTTOM,
  GRID_FRACTIONS,
  LABEL_GAP,
  TICK_LABEL_DROP,
} from "./chart-layout.ts";
import type { Plot } from "./chart-layout.ts";
import {
  chart as chartStyle,
  chartCard,
  chartGridLine,
  chartSvg,
  chartText,
  plotFrame,
} from "./experiments.css.ts";

/** The width a chart is drawn at until its card is measured. */
const UNMEASURED_WIDTH = 640;

/** What a chart draws in its card: its plot, the drawing's height, and the marks over the plot. */
export interface Drawing {
  readonly plot: Plot;
  /** The height of the whole drawing; the plot and the labels of one row under it when absent. */
  readonly height?: number;
  readonly drawn: ReactNode;
}

/** The properties of a chart in its card. */
interface FigureProps {
  readonly title: string;
  readonly description: string;
  /** What the drawing's marks are: a picture, read as one image, or marks that link to runs, which an image cannot hold, so the drawing is a group whose links are reached in turn. */
  readonly marks: "picture" | "links";
  readonly controls?: ReactNode;
  readonly legend?: ReactNode;
  readonly table: ReactNode;
  /** Draws the chart at a width in pixels, that of its card, so its text is the same size on every page. */
  readonly children: (width: number) => Drawing;
}

/**
 * A chart wrapped in a crisp bordered card, with optional controls/legend and an accessible data table behind a disclosure.
 * @param props - What the chart is of, its table and how to draw it.
 * @returns The card.
 */
export function Figure(props: FigureProps): ReactElement {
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

/** The properties of a chart's axes. */
interface AxesProps {
  readonly plot: Plot;
  readonly x: { readonly low: number; readonly high: number; readonly title: string };
  /** Absent for a chart whose rows are labelled instead, such as a bar chart. */
  readonly y?: { readonly low: number; readonly high: number; readonly title: string };
  /** Where the horizontal axis ends, when not the plot's right edge. */
  readonly right?: number;
}

/**
 * The labels of a chart's axes: the two ends of each and the titles.
 * @param props - The plot and the axes.
 * @returns The labels.
 */
export function Axes(props: AxesProps): ReactElement {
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

/** The properties of the gridlines. */
interface HorizontalGridProps {
  readonly plot: Plot;
}

/**
 * Subtle dashed horizontal gridlines inside an x/y plot area.
 * @param props - The plot.
 * @returns The lines.
 */
export function HorizontalGrid(props: HorizontalGridProps): ReactElement {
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
