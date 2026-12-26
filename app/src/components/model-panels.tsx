import {
  ActionIcon,
  Button,
  CloseButton,
  Code,
  Group,
  NativeSelect,
  Paper,
  ScrollArea,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconCrosshair from "@tabler/icons-react/icons/IconCrosshair";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import IconFlask from "@tabler/icons-react/icons/IconFlask";
import type { ReactElement, ReactNode } from "react";
import { extent } from "@mearman/motes/web";
import type { AgentLayerSpec, ParameterValue, SpaceKind } from "@mearman/motes-wasm";
import type { ViewedModel } from "../runtime/printed.ts";
import type {
  FrameResponse,
  LayerInfo,
  TopopolisInfo,
  Trace,
  ViewMode,
  ViewOptions,
} from "@mearman/motes/web";
import { agentLayerState, agentSummary } from "../agent-summary.ts";
import { download } from "../download.ts";
import { announce } from "../workbench/output-log.ts";
import { IdentifierText } from "./identifier-words.tsx";
import { LayerPanel } from "./layer-panel.tsx";
import { MetricsPlot } from "./metrics-plot.tsx";
import { ParameterPanel } from "./parameter-panel.tsx";
import { SliceControls } from "./slice-controls.tsx";
import { formatMetric } from "./stage.tsx";
import {
  inspectorCard,
  inspectorDigest,
  inspectorPrompt,
  modelPanel,
  runTable,
  runTableHeader,
  searchButton,
  stickyTableHead,
} from "./stage.css.ts";
import { TracePanel } from "./trace-panel.tsx";
import type { RenderWork } from "./world-view/renderer.ts";
import { SegmentNavigator } from "./world-view/segment-navigator.tsx";
import { absentValueText, spaceName } from "./world-view/view-model.ts";
import type { Readout } from "./world-view/view-model.ts";
import { scrollRegion } from "./scroll-region.ts";
import { WorldControls } from "./world-view/world-controls.tsx";

const ICON = 16;
const SMALL_ICON = 14;
/** The most sampled ticks the run table lists, newest first: enough to read a run's course, few enough to draw at once. */
export const RUN_TABLE_ROWS = 200;

async function copyDigest(digest: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(digest);
    announce("success", "Digest copied to the clipboard.");
  } catch (error) {
    announce(
      "problem",
      `The digest could not be copied: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** The properties of {@link ParametersPanel}. */
interface ParametersPanelProps {
  readonly model: ViewedModel;
  readonly values: Readonly<Record<string, ParameterValue>>;
  readonly onChange: (values: Readonly<Record<string, ParameterValue>>) => void;
  /** The fragment that opens an experiment searching the parameters, or undefined for a model that declares none. */
  readonly experiment: string | undefined;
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
      {props.experiment === undefined ? undefined : (
        <Button
          className={searchButton}
          component="a"
          href={props.experiment}
          leftSection={<IconFlask aria-hidden size={ICON} />}
          size="xs"
          variant="light"
        >
          Search them in an experiment
        </Button>
      )}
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
  /** Multi-scale topopolis metadata when active. */
  readonly topopolis?: TopopolisInfo | undefined;
  /** Promotes a viewed segment into simulation focus. */
  readonly onSimulateSegment?: ((segment: number) => void) | undefined;
}

/**
 * What the world draws and how: the view mode with its axes, cut and fourth-axis player, the cell layer shown, each layer's switch and swatch, and the slice through a lattice of more than two dimensions or a topopolis segment navigator.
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
    onSimulateSegment,
    sizes,
    topopolis,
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
      {topopolis === undefined || onSimulateSegment === undefined ? undefined : (
        <SegmentNavigator
          onChange={onChange}
          onSimulateSegment={onSimulateSegment}
          segmentFrame={frame?.segmentFrame}
          topopolis={topopolis}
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
          frame={frame}
          fitted={frame === undefined ? undefined : extent(frame.values)}
          onChange={onChange}
          view={view}
        />
      )}
      {sizes === undefined ||
      sizes.length <= 2 ||
      view.world !== undefined ||
      topopolis !== undefined ? undefined : (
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
  readonly model: ViewedModel;
  readonly frame: FrameResponse | undefined;
  /** What the world's space is, once the system is built. */
  readonly space: SpaceKind | undefined;
  readonly seed: number;
  readonly agentLayers: readonly AgentLayerSpec[];
  /** The label of the cell layer shown, once the system is built. */
  readonly shownLayer: string | undefined;
  /** What the last pick on the world found: a cell and every layer's value there, an orbital body, or an agent. */
  readonly readout: Readout | undefined;
  readonly onClearReadout?: (() => void) | undefined;
  /** Picks the cell at an entry of the picture, as a click on it does. */
  readonly onPickCell: (entry: number) => void;
  /** The name of the tier the picture is of, or undefined for a model of one world. */
  readonly tier: string | undefined;
  /** Traces a rule for the motes in the cell inspected: runs a traced program and gives what it told. */
  readonly trace: (program: string) => Promise<Trace>;
  readonly renderWork?: RenderWork | undefined;
  /** Multi-scale topopolis metadata when active. */
  readonly topopolis?: TopopolisInfo | undefined;
}

/** The properties of {@link Facts}. */
interface FactsProps {
  readonly caption: string;
  /** Each fact's name and value. */
  readonly rows: readonly (readonly [string, ReactNode])[];
  readonly action?: ReactNode | undefined;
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
        <Group align="center" justify="space-between" wrap="nowrap">
          <Text c="dimmed" fw={700} size="xs" ta="left" tt="uppercase">
            {props.caption}
          </Text>
          {props.action}
        </Group>
      </Table.Caption>
      <Table.Tbody>
        {props.rows.map(([name, value]) => (
          <Table.Tr key={name}>
            {/* A name breaks between its words, and inside a word only where one is wider than the column, so it never reaches into its value. */}
            <Table.Th fw={500} style={{ overflowWrap: "anywhere" }} w="36%">
              <IdentifierText name={name} />
            </Table.Th>
            <Table.Td
              ff="monospace"
              style={{ fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}
            >
              {value}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/**
 * The inspector, as NetLogo's is: the cell or agent last clicked on the world, with every layer's value at a cell, the world's tick, seed, space and digest, the metrics, and how many of each kind of agent are drawn.
 * @param props - The model, the frame, the space, the seed, the agent layers and the readout.
 * @returns The panel.
 */
export function InspectorPanel(props: InspectorPanelProps): ReactElement {
  const {
    agentLayers,
    frame,
    model,
    onClearReadout,
    onPickCell,
    readout,
    renderWork,
    seed,
    shownLayer,
    space,
    tier,
    topopolis,
    trace,
  } = props;
  const metrics = Object.entries(frame?.metrics ?? {}).map(
    ([name, value]) => [name, formatMetric(value)] as const,
  );
  const worldRows: (readonly [string, ReactNode])[] = [
    ["Model", model.title],
    ["Tick", frame === undefined ? "Building" : String(frame.tick)],
    ["Seed", String(seed)],
    ["Space", space === undefined ? "Building" : spaceName(space)],
    ...(topopolis === undefined
      ? []
      : ([["Segments", topopolis.segments.toLocaleString("en-GB")]] as const)),
    ...(topopolis?.focusSegment === undefined
      ? []
      : ([["Focus", `Segment ${topopolis.focusSegment.toLocaleString("en-GB")}`]] as const)),
    [
      "Digest",
      frame === undefined ? (
        "Building"
      ) : (
        <Group align="center" gap={4} wrap="nowrap">
          <Code className={inspectorDigest}>{frame.digest}</Code>
          <Tooltip label="Copy digest">
            <ActionIcon
              aria-label="Copy digest from the inspector"
              color="gray"
              onClick={() => {
                void copyDigest(frame.digest);
              }}
              size="sm"
              variant="subtle"
            >
              <IconCopy aria-hidden size={SMALL_ICON} />
            </ActionIcon>
          </Tooltip>
        </Group>
      ),
    ],
  ];
  const readoutCaption =
    readout === undefined
      ? ""
      : readout.kind === "cell"
        ? `Cell ${String(readout.cell)} at (${readout.coordinates.map(formatMetric).join(", ")})`
        : readout.kind === "body"
          ? readout.name
          : `${readout.layer} ${String(readout.index + 1)}`;
  const readoutRows: readonly (readonly [string, ReactNode])[] =
    readout === undefined
      ? []
      : readout.kind === "cell"
        ? readout.values.map(
            (entry) =>
              [
                entry.label,
                entry.value === undefined ? absentValueText(entry.kind) : formatMetric(entry.value),
              ] as const,
          )
        : readout.kind === "body"
          ? [
              ["Kind", readout.bodyKind],
              ...(readout.tempK === undefined
                ? []
                : [["Temp (K)", formatMetric(readout.tempK)] as const]),
              ...(readout.population === undefined
                ? []
                : [["Population", formatMetric(readout.population)] as const]),
              ...(readout.alert === undefined
                ? []
                : [["Alert", formatMetric(readout.alert)] as const]),
              ["Position", readout.position.map(formatMetric).join(", ")],
            ]
          : [["Position", readout.position.map(formatMetric).join(", ")]];

  return (
    <div className={modelPanel}>
      <Text size="sm">{model.summary}</Text>
      {readout === undefined ? (
        <Paper className={inspectorPrompt} p="xs" radius="md" withBorder>
          <Group align="center" gap="xs" wrap="nowrap">
            <IconCrosshair aria-hidden size={ICON} />
            <Text c="dimmed" size="xs">
              Click a cell or an agent on the world to read it here, or give the world the focus
              with Tab, move to a cell with the arrow keys and press Enter.
            </Text>
          </Group>
        </Paper>
      ) : (
        <Paper className={inspectorCard} p="xs" radius="md" withBorder>
          <Facts
            action={
              onClearReadout === undefined ? undefined : (
                <CloseButton aria-label="Clear selection" onClick={onClearReadout} size="sm" />
              )
            }
            caption={readoutCaption}
            rows={readoutRows}
          />
        </Paper>
      )}
      <TracePanel
        onPickCell={onPickCell}
        picked={
          readout?.kind === "cell"
            ? {
                cell: readout.cell,
                key: [tier, readout.cell, ...readout.coordinates].join("/"),
                tier,
              }
            : undefined
        }
        trace={trace}
      />
      <Facts caption="World" rows={worldRows} />
      {metrics.length === 0 ? undefined : <Facts caption="Metrics" rows={metrics} />}
      {agentLayers.length === 0 || shownLayer === undefined ? undefined : (
        <Facts
          caption="Agents"
          rows={agentLayers.map(
            (spec, index) =>
              [spec.label, agentSummary(spec, agentLayerState(frame, index), shownLayer)] as const,
          )}
        />
      )}
      {renderWork === undefined ? undefined : (
        <Facts
          caption="Render"
          rows={[
            ["Draw calls", renderWork.drawCalls.toLocaleString("en-GB")],
            ["Cells drawn", renderWork.cells.toLocaleString("en-GB")],
            ["Agents drawn", renderWork.agents.toLocaleString("en-GB")],
            ["Uploaded bytes", renderWork.bytesUploaded.toLocaleString("en-GB")],
          ]}
        />
      )}
    </div>
  );
}

/** The properties of {@link PlotsPanel}. */
interface HistoryProps {
  readonly frame: FrameResponse | undefined;
}

/** The properties of {@link RunTable}. */
interface RunTableProps extends HistoryProps {
  readonly modelId?: string;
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
export function RunTable(props: RunTableProps): ReactElement {
  const { frame, modelId } = props;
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
  if (names.length === 0) {
    return (
      <div className={modelPanel}>
        <Text c="dimmed" size="sm">
          This model has no metrics to list.
        </Text>
      </div>
    );
  }
  const rows = Array.from(frame.ticks, (tick, index) => ({ index, tick }))
    .slice(-RUN_TABLE_ROWS)
    .toReversed();
  const exportCsv = (): void => {
    const header = ["tick", ...names].join(",");
    const lines = rows.map((row) =>
      [row.tick, ...names.map((name) => frame.series[name]?.[row.index] ?? "")].join(","),
    );
    download(`${modelId ?? "motes"}-run.csv`, [header, ...lines].join("\n"), "text/csv");
  };

  return (
    <div className={runTable}>
      <div className={runTableHeader}>
        <Text c="dimmed" size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
          Each metric at sampled ticks, newest first ({rows.length} of {frame.ticks.length})
        </Text>
        <Tooltip label="Export CSV">
          <ActionIcon
            aria-label="Export CSV"
            color="gray"
            flex="none"
            onClick={exportCsv}
            size="md"
            variant="default"
          >
            <IconDownload aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
      </div>
      {/* The table scrolls inside its own region, in both directions, so a panel narrower than its columns reaches every one by the keyboard and keeps the header row in view. */}
      <ScrollArea flex={1} mih={0} type="auto" viewportProps={scrollRegion("Run table values")}>
        <Table fz="xs" highlightOnHover stickyHeader striped>
          <Table.Thead className={stickyTableHead}>
            <Table.Tr>
              <Table.Th ta="right">Tick</Table.Th>
              {names.map((name) => (
                <Table.Th key={name} ta="right">
                  <IdentifierText name={name} />
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody ff="monospace" style={{ fontVariantNumeric: "tabular-nums" }}>
            {rows.map((row) => (
              <Table.Tr key={row.tick}>
                <Table.Td ta="right">{row.tick}</Table.Td>
                {names.map((name) => {
                  const value = frame.series[name]?.[row.index];

                  return (
                    <Table.Td key={name} ta="right">
                      {value === undefined ? "" : formatMetric(value)}
                    </Table.Td>
                  );
                })}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </div>
  );
}
