import {
  Box,
  Group,
  Text,
  UnstyledButton,
  useComputedColorScheme,
  VisuallyHidden,
} from "@mantine/core";
import { useState } from "react";
import type { PointerEvent, ReactElement } from "react";
import { categoricalClassCount, paletteColour } from "@mearman/motes/web";
import { plotLines } from "../plot.ts";
import { IdentifierText } from "./identifier-words.tsx";
import { PLOT_FOOTER_GAP_PX } from "./plot-sizes.ts";
import {
  legendEntry,
  plotCrosshair,
  plotFrame,
  plotWaiting,
  plotGridLine,
  plotLegendChip,
  plotRange,
  plotRow,
  plotRowCompact,
  plotRowHeader,
  plotScale,
  plotValue,
  plotSvg,
  swatch,
} from "./stage.css.ts";

/** The properties of the metrics plot. */
interface MetricsPlotProps {
  /** Draws each series' plot as short as its labels allow, its scale on its name's line rather than beside its line, and leaves out the legend chips that hide a series: each series' plot is named above its line, and the Plots panel keeps the chips. */
  readonly compact?: boolean;
  /** The sampled ticks. */
  readonly ticks: ArrayLike<number>;
  /** Each metric at the sampled ticks. */
  readonly series: Readonly<Record<string, ArrayLike<number>>>;
}

const PLOT_WIDTH = 640;
/** The height of one series' own plot, in the plot's own units: each series is drawn on its own scale, so a count in thousands and a ratio below one are each readable. */
const ROW_HEIGHT = 56;
const PLOT_PADDING = 6;
const HALF = 0.5;
const GRID_FRACTIONS = [HALF] as const;
const PRECISION = 4;
/** How much of a series' colour stays when it is darkened for the light scheme: the palette's orange and sky blue are below the 3:1 contrast of graphical objects (WCAG 2.2 SC 1.4.11) on the light panel as they are, and this share of each clears it. */
const LIGHT_SHARE = 0.7;

function formatValue(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString("en-GB") : value.toPrecision(PRECISION);
}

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
 * A time series of the metrics, one plot for each metric on its own scale with its least and greatest value beside it, so metrics of different units are each readable; with subtle gridlines, a hover crosshair shared by the plots, and clickable legend chips that hide a metric.
 * @param props - The ticks and series.
 * @returns The plots with their legend, or that there is nothing to plot.
 */
export function MetricsPlot(props: MetricsPlotProps): ReactElement {
  const scheme = useComputedColorScheme("light");
  const compact = props.compact === true;
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [hovered, setHovered] = useState<number>();
  const innerWidth = PLOT_WIDTH - PLOT_PADDING * 2;
  const innerHeight = ROW_HEIGHT - PLOT_PADDING * 2;
  const lines = plotLines(props.ticks, props.series, {
    height: innerHeight,
    width: innerWidth,
  });
  const summary = lines.map(
    (line) => `${line.name} from ${String(line.low)} to ${String(line.high)}`,
  );
  const firstTick = props.ticks[0] ?? 0;
  const lastTick = props.ticks[props.ticks.length - 1] ?? firstTick;
  const span = Math.max(1, lastTick - firstTick);

  const toggleSeries = (name: string): void => {
    setHidden((previous) => {
      const next = new Set(previous);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }

      return next;
    });
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>): void => {
    if (props.ticks.length === 0) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const svgX = ((event.clientX - rect.left) / rect.width) * PLOT_WIDTH - PLOT_PADDING;
    const clampedX = Math.max(0, Math.min(innerWidth, svgX));
    const targetTick = firstTick + (clampedX / innerWidth) * span;
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < props.ticks.length; index += 1) {
      const candidate = props.ticks[index];
      if (candidate !== undefined) {
        const distance = Math.abs(candidate - targetTick);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      }
    }
    setHovered(bestIndex);
  };

  const shownTickIndex =
    hovered !== undefined && hovered < props.ticks.length ? hovered : undefined;
  const hoveredTick = shownTickIndex === undefined ? undefined : props.ticks[shownTickIndex];
  const crosshairX =
    hoveredTick === undefined ? undefined : ((hoveredTick - firstTick) / span) * innerWidth;
  // One sample is no line: the plot says it waits for the next instead of drawing a lone dot.
  const waiting = props.ticks.length === 1;
  const sampleIndex = shownTickIndex ?? Math.max(0, props.ticks.length - 1);
  let rightLabel = `Tick ${lastTick.toLocaleString("en-GB")}`;
  if (hoveredTick !== undefined) {
    rightLabel = `Hovering tick ${hoveredTick.toLocaleString("en-GB")}`;
  } else if (lastTick === firstTick) {
    rightLabel = "1 sample";
  }

  if (lines.length === 0) {
    return (
      <Text c="dimmed" size={compact ? "xs" : "sm"}>
        This model has no metrics to plot.
      </Text>
    );
  }

  return (
    <Box component="figure" m={0}>
      {lines.map((line, index) => {
        if (hidden.has(line.name)) {
          return undefined;
        }
        const colour = lineColour(index, scheme);
        const value = props.series[line.name]?.[sampleIndex];
        const scaled = Number.isFinite(line.low) && Number.isFinite(line.high);

        return (
          <div
            className={compact ? plotRowCompact : plotRow}
            data-series={line.name}
            key={line.name}
          >
            <div className={plotRowHeader}>
              <Text c="dimmed" component="span" size="xs">
                <IdentifierText name={line.name} />
              </Text>
              {compact && scaled ? (
                // A compact plot's line is too short for its scale beside it, so the scale reads on the header's line.
                <span className={plotRange} data-scale>
                  <span>{formatValue(line.low)}</span>
                  {line.high === line.low ? undefined : (
                    <>
                      {" to "}
                      <span>{formatValue(line.high)}</span>
                    </>
                  )}
                </span>
              ) : undefined}
              {value !== undefined && Number.isFinite(value) ? (
                <Text className={plotValue} component="span" ff="monospace" size="xs">
                  {formatValue(value)}
                </Text>
              ) : undefined}
            </div>
            {compact ? undefined : (
              <div className={plotScale} data-scale>
                {scaled ? (
                  <>
                    <span>{formatValue(line.high)}</span>
                    {line.high === line.low ? undefined : <span>{formatValue(line.low)}</span>}
                  </>
                ) : undefined}
              </div>
            )}
            <svg
              aria-label={`${line.name} over time, from ${String(line.low)} to ${String(line.high)}.`}
              className={plotSvg}
              onPointerLeave={() => {
                setHovered(undefined);
              }}
              onPointerMove={onPointerMove}
              preserveAspectRatio="none"
              role="img"
              viewBox={`0 0 ${String(PLOT_WIDTH)} ${String(ROW_HEIGHT)}`}
            >
              <rect className={plotFrame} height={ROW_HEIGHT} width={PLOT_WIDTH} />
              <g transform={`translate(${String(PLOT_PADDING)} ${String(PLOT_PADDING)})`}>
                {GRID_FRACTIONS.map((fraction) => (
                  <line
                    className={plotGridLine}
                    key={fraction}
                    x1={0}
                    x2={innerWidth}
                    y1={innerHeight * fraction}
                    y2={innerHeight * fraction}
                  />
                ))}
                {waiting ? undefined : (
                  <polyline
                    fill="none"
                    points={line.points}
                    stroke={colour}
                    strokeLinejoin="round"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {crosshairX === undefined ? undefined : (
                  <line
                    className={plotCrosshair}
                    data-crosshair=""

                    x1={crosshairX}
                    x2={crosshairX}
                    y1={0}
                    y2={innerHeight}
                  />
                )}
              </g>
            </svg>
            {waiting ? (
              <Text c="dimmed" className={plotWaiting} component="span" size="xs">
                Waiting for the first tick
              </Text>
            ) : undefined}
          </div>
        );
      })}
      <Group gap="xs" justify="space-between" mt={PLOT_FOOTER_GAP_PX}>
        <Text c="dimmed" ff="monospace" size="xs">
          Tick {firstTick.toLocaleString("en-GB")}
        </Text>
        <Text c="dimmed" ff="monospace" size="xs">
          {rightLabel}
        </Text>
      </Group>
      <Group component="figcaption" gap={6} mt={PLOT_FOOTER_GAP_PX} wrap="wrap">
        <VisuallyHidden>{summary.join("; ")}</VisuallyHidden>
        {(compact ? [] : lines).map((line, index) => {
          const isHidden = hidden.has(line.name);
          const colour = lineColour(index, scheme);

          return (
            <UnstyledButton
              aria-pressed={!isHidden}
              className={plotLegendChip}
              data-hidden={isHidden ? "" : undefined}
              key={line.name}
              onClick={() => {
                toggleSeries(line.name);
              }}
            >
              <Group className={legendEntry} component="span" gap={6} wrap="nowrap">
                <span className={swatch} style={{ background: colour }} />
                <Text component="span" size="xs">
                  {line.name}
                </Text>
              </Group>
            </UnstyledButton>
          );
        })}
      </Group>
    </Box>
  );
}
