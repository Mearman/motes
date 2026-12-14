import { Button, Code, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { IconFlask } from "@tabler/icons-react";
import type { ReactElement, ReactNode } from "react";
import type { AgentLayerSpec, ModelDefinition, ParameterValue } from "@mearman/motes-wasm";
import type { FrameResponse, LayerInfo, ViewMode, ViewOptions } from "@mearman/motes/web";
import { agentSummary } from "../agent-summary.ts";
import { newExperimentHash } from "../route.ts";
import { LayerPanel } from "./layer-panel.tsx";
import { MetricsPlot } from "./metrics-plot.tsx";
import { ParameterPanel } from "./parameter-panel.tsx";
import { SliceControls } from "./slice-controls.tsx";
import { formatMetric } from "./stage.tsx";
import { modelPanel, searchButton } from "./stage.css.ts";
import type { Readout } from "./world-view/view-model.ts";
import { WorldControls } from "./world-view/world-controls.tsx";

const ICON = 16;
/** The most sampled ticks the run table lists, newest first: enough to read a run's course, few enough to draw at once. */
export const RUN_TABLE_ROWS = 200;

/** The properties of {@link ParametersPanel}. */
interface ParametersPanelProps {
  readonly model: ModelDefinition;
  readonly values: Readonly<Record<string, ParameterValue>>;
  readonly onChange: (values: Readonly<Record<string, ParameterValue>>) => void;
}

/**
 * The model's parameters, and a way to search them in an experiment.
 * @param props - The model, its values and the change handler.
 * @returns The panel.
 */
export function ParametersPanel(props: ParametersPanelProps): ReactElement {
  return (
    <div className={modelPanel}>
      <ParameterPanel model={props.model} onChange={props.onChange} values={props.values} />
      <Button
        className={searchButton}
        component="a"
        href={newExperimentHash(props.model.id)}
        leftSection={<IconFlask aria-hidden size={ICON} />}
        size="xs"
        variant="light"
      >
        Search them in an experiment
      </Button>
    </div>
  );
}

/** The properties of {@link LayersPanel}. */
interface LayersPanelProps {
  readonly layers: readonly LayerInfo[];
  readonly agentLayers: readonly AgentLayerSpec[];
  readonly frame: FrameResponse | undefined;
  /** The number of cells along each lattice axis, once the system is built. */
  readonly sizes: readonly number[] | undefined;
  readonly view: ViewOptions;
  readonly onChange: (view: ViewOptions) => void;
  /** The view modes the space offers, the preferred first, once the system is built. */
  readonly modes: readonly ViewMode[] | undefined;
  /** Whether the browser can draw in three dimensions. */
  readonly drawable: boolean;
  /** Whether the view controls sit in a strip under the picture instead, as on a phone. */
  readonly controlsBesidePicture: boolean;
}

/**
 * What the world draws and how: the view mode with its axes, cut and fourth-axis player, the cell layer shown, each layer's switch and swatch, and the slice through a lattice of more than two dimensions.
 * @param props - The layers, the frame, the axis sizes, the view, its change handler, the modes and whether 3D can be drawn.
 * @returns The panel.
 */
export function LayersPanel(props: LayersPanelProps): ReactElement {
  const {
    agentLayers,
    controlsBesidePicture,
    drawable,
    frame,
    layers,
    modes,
    onChange,
    sizes,
    view,
  } = props;
  const layer = layers[view.layer];

  return (
    <div className={modelPanel}>
      {modes === undefined || controlsBesidePicture ? undefined : (
        <WorldControls
          drawable={drawable}
          modes={modes}
          onChange={onChange}
          sizes={sizes ?? []}
          view={view}
        />
      )}
      {layers.length > 1 ? (
        <NativeSelect
          data={layers.map((entry, index) => ({ label: entry.label, value: String(index) }))}
          label="Layer"
          onChange={(event) => {
            onChange({ ...view, layer: Number(event.currentTarget.value) });
          }}
          size="xs"
          value={String(view.layer)}
        />
      ) : undefined}
      {layer === undefined ? (
        <Text c="dimmed" size="sm">
          The layers are listed once the model is built.
        </Text>
      ) : (
        <LayerPanel
          agentLayers={agentLayers}
          cells={layer}
          drawn={frame?.agents ?? []}
          onChange={onChange}
          view={view}
        />
      )}
      {sizes === undefined || sizes.length <= 2 || view.world !== undefined ? undefined : (
        <Stack gap="xs">
          <Title order={3} size="sm">
            Slice
          </Title>
          <SliceControls onChange={onChange} sizes={sizes} view={view} />
        </Stack>
      )}
    </div>
  );
}

/** The properties of {@link InspectorPanel}. */
interface InspectorPanelProps {
  readonly model: ModelDefinition;
  readonly frame: FrameResponse | undefined;
  readonly sizes: readonly number[] | undefined;
  readonly seed: number;
  readonly agentLayers: readonly AgentLayerSpec[];
  /** What the last pick on the world found: a cell and every layer's value there, or an agent. */
  readonly readout: Readout | undefined;
}

/** The properties of {@link Facts}. */
interface FactsProps {
  readonly caption: string;
  /** Each fact's name and value. */
  readonly rows: readonly (readonly [string, ReactNode])[];
}

/**
 * A table of names and values with a caption, for the inspector's sections.
 * @param props - The caption and the rows.
 * @returns The table.
 */
function Facts(props: FactsProps): ReactElement {
  return (
    <Table captionSide="top" fz="xs" layout="fixed" verticalSpacing={4} withRowBorders={false}>
      <Table.Caption>
        <Text fw={700} size="xs" ta="left" tt="uppercase">
          {props.caption}
        </Text>
      </Table.Caption>
      <Table.Tbody>
        {props.rows.map(([name, value]) => (
          <Table.Tr key={name}>
            <Table.Th fw={500} w="45%">
              {name}
            </Table.Th>
            <Table.Td ff="monospace">{value}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/**
 * The inspector, as NetLogo's is: the cell or agent last clicked on the world, with every layer's value at a cell, the world's tick, seed, lattice and digest, the metrics, and how many of each kind of agent are drawn.
 * @param props - The model, the frame, the axis sizes, the seed, the agent layers and the readout.
 * @returns The panel.
 */
export function InspectorPanel(props: InspectorPanelProps): ReactElement {
  const { agentLayers, frame, model, readout, seed, sizes } = props;

  return (
    <div className={modelPanel}>
      <Text size="sm">{model.summary}</Text>
      {readout === undefined ? (
        <Text c="dimmed" size="xs">
          Click a cell or an agent on the world to read it here.
        </Text>
      ) : readout.kind === "cell" ? (
        <Facts
          caption={`Cell ${String(readout.cell)} at (${readout.coordinates.map(formatMetric).join(", ")})`}
          rows={readout.values.map((entry) => [entry.label, formatMetric(entry.value)] as const)}
        />
      ) : (
        <Facts
          caption={`${readout.layer} ${String(readout.index + 1)}`}
          rows={[["Position", readout.position.map(formatMetric).join(", ")]]}
        />
      )}
      <Facts
        caption="World"
        rows={[
          ["Model", model.title],
          ["Tick", frame === undefined ? "Building" : String(frame.tick)],
          ["Seed", String(seed)],
          ["Lattice", sizes === undefined ? "Building" : sizes.join(" × ")],
          ["Digest", frame === undefined ? "Building" : <Code fz="xs">{frame.digest}</Code>],
        ]}
      />
      <Facts
        caption="Metrics"
        rows={Object.entries(frame?.metrics ?? {}).map(
          ([name, value]) => [name, formatMetric(value)] as const,
        )}
      />
      {agentLayers.length === 0 ? undefined : (
        <Facts
          caption="Agents"
          rows={agentLayers.map((spec, index) => {
            const marks = frame?.agents.find((entry) => entry.index === index)?.marks;

            return [spec.label, agentSummary(spec, marks, marks === undefined)] as const;
          })}
        />
      )}
    </div>
  );
}

/** The properties of {@link PlotsPanel} and {@link RunTable}. */
interface HistoryProps {
  readonly frame: FrameResponse | undefined;
}

/**
 * The metrics over time, drawn as lines.
 * @param props - The frame whose history is drawn.
 * @returns The panel.
 */
export function PlotsPanel(props: HistoryProps): ReactElement {
  const { frame } = props;

  return (
    <div className={modelPanel}>
      {frame === undefined || frame.ticks.length === 0 ? (
        <Text c="dimmed" size="sm">
          The plot starts with the first tick.
        </Text>
      ) : (
        <MetricsPlot series={frame.series} ticks={frame.ticks} />
      )}
    </div>
  );
}

/**
 * The metrics at each sampled tick as a table, newest first: the plot's numbers, readable by anyone.
 * @param props - The frame whose history is listed.
 * @returns The panel.
 */
export function RunTable(props: HistoryProps): ReactElement {
  const { frame } = props;
  if (frame === undefined || frame.ticks.length === 0) {
    return (
      <div className={modelPanel}>
        <Text c="dimmed" size="sm">
          The table fills as the model runs.
        </Text>
      </div>
    );
  }
  const names = Object.keys(frame.series);
  const rows = Array.from(frame.ticks, (tick, index) => ({ index, tick }))
    .slice(-RUN_TABLE_ROWS)
    .toReversed();

  return (
    <Table fz="xs" highlightOnHover stickyHeader striped>
      <Table.Caption>Each metric at the sampled ticks, newest first.</Table.Caption>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Tick</Table.Th>
          {names.map((name) => (
            <Table.Th key={name}>{name}</Table.Th>
          ))}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody ff="monospace">
        {rows.map((row) => (
          <Table.Tr key={row.tick}>
            <Table.Td>{row.tick}</Table.Td>
            {names.map((name) => {
              const value = frame.series[name]?.[row.index];

              return (
                <Table.Td key={name}>{value === undefined ? "" : formatMetric(value)}</Table.Td>
              );
            })}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
