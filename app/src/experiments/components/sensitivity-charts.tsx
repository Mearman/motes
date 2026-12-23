import { Table } from "@mantine/core";
import type { ReactElement } from "react";
import type { AnalysisOutcome } from "@mearman/motes-wasm";
import { formatNumber, linearScale, sensitivityBars } from "../chart-data.ts";
import type { Bar, BarGroup } from "../chart-data.ts";
import { Axes, Figure } from "./chart-frame.tsx";
import type { Drawing } from "./chart-frame.tsx";
import {
  CHARACTER_WIDTH,
  GRID_FRACTIONS,
  LABEL_GAP,
  LINE_HEIGHT,
  PLOT_HEIGHT,
  RIGHT,
  TOP,
} from "./chart-layout.ts";
import type { Plot } from "./chart-layout.ts";
import {
  bar as barStyle,
  chartGrid,
  chartGridLine,
  chartText,
  whisker,
} from "./experiments.css.ts";

/** Room a bar chart keeps right for the value written after a bar and its interval. */
const VALUE_ROOM = 56;
/** The least height of a bar's own part of its row. */
const MIN_BAR_ROW = 20;
/** Cap bar thickness so a 1-parameter sensitivity chart never draws an oversized block. */
const MAX_BAR_HEIGHT = 36;
const BAR_FILL_RATIO = 0.52;
const BAR_RADIUS = 3;

/**
 * The values a bar's marks reach: zero, where it starts, its value and the ends of its interval.
 * @param bar - The bar.
 * @returns The values.
 */
function drawnValues(bar: Bar): readonly number[] {
  return bar.interval === undefined ? [0, bar.value] : [0, bar.value, ...bar.interval];
}

function BarChart(props: { readonly group: BarGroup }): ReactElement {
  const { group } = props;
  const values = group.bars.flatMap((bar) => drawnValues(bar));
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
            const drawnTo = Math.max(...drawnValues(bar).map((value) => x.at(value)));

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
                  x={drawnTo + LABEL_GAP}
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
      description={`${group.title} of each varied parameter${group.bars.some((bar) => bar.interval !== undefined) ? ", with a whisker for its bootstrap interval" : ""}; the value is also written after each bar.`}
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
