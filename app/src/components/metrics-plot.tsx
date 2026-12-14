import { Box, Group, Text, UnstyledButton, useComputedColorScheme } from "@mantine/core";
import { useState } from "react";
import type { PointerEvent, ReactElement } from "react";
import { categoricalClassCount, paletteColour } from "@mearman/motes/web";
import { plotLines } from "../plot.ts";
import {
  legendEntry,
  plotCrosshair,
  plotFrame,
  plotGridLine,
  plotLegendChip,
  plotSvg,
  swatch,
} from "./stage.css.ts";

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
const QUARTER = 0.25;
const THREE_QUARTERS = 0.75;
const GRID_FRACTIONS = [QUARTER, HALF, THREE_QUARTERS] as const;
const PRECISION = 4;
const SINGLE_POINT_RADIUS = 3;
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
 * A time series of the metrics, each scaled to its own range, with subtle gridlines, pointer hover crosshair, and clickable legend chips.
 * @param props - The ticks and series.
 * @returns The plot with its legend.
 */
export function MetricsPlot(props: MetricsPlotProps): ReactElement {
  const scheme = useComputedColorScheme("light");
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [hovered, setHovered] = useState<number>();
  const innerWidth = PLOT_WIDTH - PLOT_PADDING * 2;
  const innerHeight = PLOT_HEIGHT - PLOT_PADDING * 2;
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
  const sampleIndex = shownTickIndex ?? Math.max(0, props.ticks.length - 1);
  let rightLabel = `Tick ${lastTick.toLocaleString("en-GB")}`;
  if (hoveredTick !== undefined) {
    rightLabel = `Hovering tick ${hoveredTick.toLocaleString("en-GB")}`;
  } else if (lastTick === firstTick) {
    rightLabel = "1 sample";
  }

  return (
    <Box component="figure" m={0}>
      <svg
        aria-label={`Metrics over time. ${summary.join("; ")}.`}
        className={plotSvg}
        onPointerLeave={() => {
          setHovered(undefined);
        }}
        onPointerMove={onPointerMove}
        preserveAspectRatio="none"
        role="img"
        viewBox={`0 0 ${String(PLOT_WIDTH)} ${String(PLOT_HEIGHT)}`}
      >
        <rect className={plotFrame} height={PLOT_HEIGHT} width={PLOT_WIDTH} />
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
          {lines.map((line, index) => {
            if (hidden.has(line.name)) {
              return undefined;
            }
            const colour = lineColour(index, scheme);
            if (props.ticks.length === 1) {
              return (
                <circle
                  cx={SINGLE_POINT_RADIUS}
                  cy={innerHeight * HALF}
                  fill={colour}
                  key={line.name}
                  r={SINGLE_POINT_RADIUS}
                />
              );
            }

            return (
              <polyline
                fill="none"
                key={line.name}
                points={line.points}
                stroke={colour}
                strokeLinejoin="round"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {crosshairX === undefined ? undefined : (
            <line
              className={plotCrosshair}
              x1={crosshairX}
              x2={crosshairX}
              y1={0}
              y2={innerHeight}
            />
          )}
        </g>
      </svg>
      <Group gap="xs" justify="space-between" mt={4}>
        <Text c="dimmed" ff="monospace" size="xs">
          Tick {firstTick.toLocaleString("en-GB")}
        </Text>
        <Text c="dimmed" ff="monospace" size="xs">
          {rightLabel}
        </Text>
      </Group>
      <Group component="figcaption" gap={6} mt={4} wrap="wrap">
        {lines.map((line, index) => {
          const isHidden = hidden.has(line.name);
          const value = props.series[line.name]?.[sampleIndex];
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
                {value !== undefined && Number.isFinite(value) ? (
                  <Text c="dimmed" component="span" ff="monospace" size="xs">
                    {formatValue(value)}
                  </Text>
                ) : undefined}
              </Group>
            </UnstyledButton>
          );
        })}
      </Group>
    </Box>
  );
}
