import { Box, Group, Text } from "@mantine/core";
import type { ReactElement } from "react";
import { categoricalClassCount, paletteColour } from "@mearman/motes/web";
import { plotLines } from "../plot.ts";
import { plotFrame, plotSvg, swatch } from "./stage.css.ts";

/** The properties of the metrics plot. */
interface MetricsPlotProps {
  /** The sampled ticks. */
  readonly ticks: ArrayLike<number>;
  /** Each metric at the sampled ticks. */
  readonly series: Readonly<Record<string, ArrayLike<number>>>;
}

const PLOT_WIDTH = 640;
const PLOT_HEIGHT = 160;
const PLOT_PADDING = 6;
const HALF = 0.5;

/**
 * The colour of the nth metric: the colour-blind safe categorical palette, so lines stay apart for everyone and in either colour scheme.
 * @param index - The metric's position.
 * @returns A CSS colour.
 */
export function lineColour(index: number): string {
  const classes = categoricalClassCount();
  const [red, green, blue] = paletteColour("categorical", ((index % classes) + HALF) / classes);

  return `rgb(${String(red)} ${String(green)} ${String(blue)})`;
}

/**
 * A time series of the metrics, each scaled to its own range, in plain SVG on the panel's colours, with a legend naming each line.
 * @param props - The ticks and series.
 * @returns The plot with its legend.
 */
export function MetricsPlot(props: MetricsPlotProps): ReactElement {
  const lines = plotLines(props.ticks, props.series, {
    height: PLOT_HEIGHT - PLOT_PADDING * 2,
    width: PLOT_WIDTH - PLOT_PADDING * 2,
  });
  const summary = lines.map(
    (line) => `${line.name} from ${String(line.low)} to ${String(line.high)}`,
  );

  return (
    <Box component="figure" m={0}>
      <svg
        aria-label={`Metrics over time. ${summary.join("; ")}.`}
        className={plotSvg}
        preserveAspectRatio="none"
        role="img"
        viewBox={`0 0 ${String(PLOT_WIDTH)} ${String(PLOT_HEIGHT)}`}
      >
        <rect className={plotFrame} height={PLOT_HEIGHT} width={PLOT_WIDTH} />
        <g transform={`translate(${String(PLOT_PADDING)} ${String(PLOT_PADDING)})`}>
          {lines.map((line, index) => (
            <polyline
              fill="none"
              key={line.name}
              points={line.points}
              stroke={lineColour(index)}
              strokeLinejoin="round"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      </svg>
      <Group component="figcaption" gap="xs" mt={6}>
        {lines.map((line, index) => (
          <Group component="span" gap={6} key={line.name} wrap="nowrap">
            <span className={swatch} style={{ background: lineColour(index) }} />
            <Text component="span" size="xs">
              {line.name}
            </Text>
          </Group>
        ))}
      </Group>
    </Box>
  );
}
