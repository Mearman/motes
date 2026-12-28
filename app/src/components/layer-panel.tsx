import { Card, Checkbox, Group, Stack, Text } from "@mantine/core";
import type { ReactElement, ReactNode } from "react";
import type { FrameResponse, LayerInfo, ViewOptions } from "@mearman/motes/web";
import type { AgentLayerSpec } from "@mearman/motes-wasm";
import { agentSwatch, paletteEnds, paletteSwatch } from "../agent-drawing.ts";
import { agentLayerState, agentSummary } from "../agent-summary.ts";
import {
  agentSwatch as agentSwatchClass,
  cellsSwatch,
  colourBar,
  headedSwatch,
  layerCard,
  valueList,
} from "./stage.css.ts";
import { formatMetric } from "./stage.tsx";

/** What a legend end reads before a picture has been drawn to fit it to. */
const PENDING = "…";

/** The properties of the panel that says what is drawn and switches each layer on and off. */
interface LayerPanelProps {
  /** The cell layer shown, or the bare cells of a tier without one, which have no card to switch. */
  readonly cells: LayerInfo;
  /** The model's agent layers. */
  readonly agentLayers: readonly AgentLayerSpec[];
  /** The latest frame, which holds the marks of the drawn agent layers and whether the cells are drawn over another layer. */
  readonly frame: Pick<FrameResponse, "agents" | "ground" | "view"> | undefined;
  /** The values the colours stand for when the layer's range is fitted to the picture: the least and the greatest drawn, or none before a picture is drawn. */
  readonly fitted: readonly [number, number] | undefined;
  /** The view, whose switches the panel reads. */
  readonly view: ViewOptions;
  /** Called with the view after a switch. */
  readonly onChange: (view: ViewOptions) => void;
}

/** The properties of one layer's card. */
interface LayerCardProps {
  readonly label: string;
  readonly swatch: ReactElement;
  /** What the layer shows now, such as how many of its agents the slice holds. */
  readonly detail: string | undefined;
  readonly checked: boolean;
  readonly extra?: ReactNode;
  readonly onChange: (checked: boolean) => void;
}

/**
 * One layer as a card in the manner of a sprite list: its swatch, its name, what it shows and a switch that hides it.
 * @param props - The layer's name, swatch, detail and switch.
 * @returns The card.
 */
function LayerCard(props: LayerCardProps): ReactElement {
  return (
    <Card
      className={layerCard}
      data-hidden={props.checked ? undefined : ""}
      p="xs"
      radius="md"
      withBorder
    >
      <Checkbox
        checked={props.checked}
        description={props.detail}
        label={
          <Group component="span" gap={8} wrap="nowrap">
            {props.swatch}
            <span>{props.label}</span>
          </Group>
        }
        onChange={(event) => {
          props.onChange(event.currentTarget.checked);
        }}
        size="sm"
      />
      {props.extra}
    </Card>
  );
}

/** The properties of {@link ValueSwatches}. */
interface ValueSwatchesProps {
  /** The colours of the least and the greatest value. */
  readonly colours: readonly [string, string];
  /** What the least and the greatest value read. */
  readonly labels: readonly [string, string];
  /** The layer's name, which names the list. */
  readonly layer: string;
}

/**
 * The legend of a layer of two values: a swatch of each value's colour beside the value, since a bar between two colours reads as a scale, or as a half-filled progress bar.
 * @param props - The colours, the values and the layer's name.
 * @returns The list of the two values.
 */
function ValueSwatches(props: ValueSwatchesProps): ReactElement {
  const { colours, labels, layer } = props;
  const ends = [
    { colour: colours[0], end: "least", label: labels[0] },
    { colour: colours[1], end: "greatest", label: labels[1] },
  ] as const;

  return (
    <Group aria-label={`${layer} colours`} className={valueList} component="ul" gap="md" mt="xs">
      {ends.map(({ colour, end, label }) => (
        <Group component="li" gap={6} key={end} wrap="nowrap">
          <span className={cellsSwatch} data-swatch="" style={{ background: colour }} />
          <Text c="dimmed" ff="monospace" size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
            {label}
          </Text>
        </Group>
      ))}
    </Group>
  );
}

/**
 * The legend of the picture and the switch of each layer: the cells (patches) and each layer of free motes (agents) as a card with its swatch and how many of its motes the slice shows. Each switch is a checkbox, so the keyboard and a screen reader reach it, and the counts are plain text.
 * @param props - The layers, the latest marks, the view and the change handler.
 * @returns The panel.
 */
export function LayerPanel(props: LayerPanelProps): ReactElement {
  const { agentLayers, cells, fitted, frame, onChange, view } = props;
  const gradient = paletteSwatch(cells.palette);
  const range = cells.range === "auto" ? fitted : cells.range;
  const [lowLabel, highLabel] =
    range === undefined ? [PENDING, PENDING] : [formatMetric(range[0]), formatMetric(range[1])];

  return (
    <Stack aria-label="Layers" gap="xs" role="group">
      <Text c="dimmed" fw={700} size="xs" tt="uppercase">
        Patches
      </Text>
      {cells.bare === true ? (
        <Text c="dimmed" size="sm">
          No layer shows these patches, so the cells are drawn empty.
        </Text>
      ) : (
        <LayerCard
          checked={view.cells}
          detail={
            cells.ground === undefined || frame?.ground === undefined
              ? undefined
              : `Drawn over ${cells.ground.label}`
          }
          extra={
            cells.palette === "binary" ? (
              <ValueSwatches
                colours={paletteEnds(cells.palette)}
                labels={[lowLabel, highLabel]}
                layer={cells.label}
              />
            ) : (
              <Stack gap={4} mt="xs">
                <div className={colourBar} style={{ background: gradient }} />
                <Group justify="space-between" wrap="nowrap">
                  <Text
                    c="dimmed"
                    ff="monospace"
                    size="xs"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {lowLabel}
                  </Text>
                  <Text
                    c="dimmed"
                    ff="monospace"
                    size="xs"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {highLabel}
                  </Text>
                </Group>
              </Stack>
            )
          }
          label={cells.label}
          onChange={(checked) => {
            onChange({ ...view, cells: checked });
          }}
          swatch={<span className={cellsSwatch} style={{ background: gradient }} />}
        />
      )}
      <Text c="dimmed" fw={700} mt="xs" size="xs" tt="uppercase">
        Agents
      </Text>
      {agentLayers.length === 0 ? (
        <Text c="dimmed" size="sm">
          This model has no free agents: everything is a patch.
        </Text>
      ) : (
        agentLayers.map((spec, index) => {
          const hidden = view.hiddenAgents.includes(index);

          return (
            <LayerCard
              checked={!hidden}
              detail={agentSummary(
                spec,
                hidden ? "hidden" : agentLayerState(frame, index),
                cells.label,
              )}
              key={spec.label}
              label={spec.label}
              onChange={(checked) => {
                const others = view.hiddenAgents.filter((entry) => entry !== index);
                onChange({
                  ...view,
                  hiddenAgents: checked ? others : [...others, index].toSorted((a, b) => a - b),
                });
              }}
              swatch={
                <span
                  className={spec.heading === undefined ? agentSwatchClass : headedSwatch}
                  style={{ background: agentSwatch(spec) }}
                />
              }
            />
          );
        })
      )}
    </Stack>
  );
}
