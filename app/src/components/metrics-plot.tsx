import { Box, Group, Text, useComputedColorScheme } from "@mantine/core";
import type { ReactElement } from "react";
import { categoricalClassCount, paletteColour } from "@mearman/motes/web";
import { plotLines } from "../plot.ts";
import { legendEntry, plotFrame, plotSvg, swatch } from "./stage.css.ts";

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
/** How much of a series' colour stays when it is darkened for the light scheme: the palette's orange and sky blue are below the 3:1 contrast of graphical objects (WCAG 2.2 SC 1.4.11) on the light panel as they are, and this share of each clears it. */
const LIGHT_SHARE = 0.7;

/**
 * The colour of the nth metric: the colour-blind safe categorical palette, so lines stay apart for everyone and in either colour scheme.
 * @param index - The metric's position.
 * @param scheme - The colour scheme it is drawn in: the colours are darkened on the light panel, where the palette's lightest are too pale to see.
 * @returns A CSS colour.
 */
export function lineColour(index: number, scheme: "dark" | "light"): string {
  const classes = categoricalClassCount();
  const share = scheme === "light" ? LIGHT_SHARE : 1;
  const [red, green, blue] = paletteColour("categorical", ((index % classes) + HALF) / classes).map(
    (channel) => Math.round(channel * share),
  );

  return `rgb(${String(red)} ${String(green)} ${String(blue)})`;
}

/**
 * A time series of the metrics, each scaled to its own range, in plain SVG on the panel's colours, with a legend naming each line.
 * @param props - The ticks and series.
 * @returns The plot with its legend.
 */
export function MetricsPlot(props: MetricsPlotProps): ReactElement {
  const scheme = useComputedColorScheme("light");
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
              stroke={lineColour(index, scheme)}
              strokeLinejoin="round"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      </svg>
      <Group component="figcaption" gap="xs" mt={6}>
        {lines.map((line, index) => (
          <Group className={legendEntry} component="span" gap={6} key={line.name} wrap="nowrap">
            <span className={swatch} style={{ background: lineColour(index, scheme) }} />
            <Text component="span" size="xs">
              {line.name}
            </Text>
          </Group>
        ))}
      </Group>
    </Box>
  );
}
