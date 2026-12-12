import { Card, Checkbox, Group, Stack, Text } from "@mantine/core";
import type { ReactElement } from "react";
import type { AgentLayerMarks, LayerInfo, ViewOptions } from "@mearman/motes/web";
import type { AgentLayerSpec } from "@mearman/motes-wasm";
import { agentSwatch, paletteSwatch } from "../agent-drawing.ts";
import { agentSummary } from "../agent-summary.ts";
import { agentSwatch as agentSwatchClass, cellsSwatch, headedSwatch } from "./stage.css.ts";

/** The properties of the panel that says what is drawn and switches each layer on and off. */
interface LayerPanelProps {
  /** The cell layer shown. */
  readonly cells: LayerInfo;
  /** The model's agent layers. */
  readonly agentLayers: readonly AgentLayerSpec[];
  /** The marks of the drawn agent layers in the latest frame. */
  readonly drawn: readonly AgentLayerMarks[];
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
  readonly onChange: (checked: boolean) => void;
}

/**
 * One layer as a card in the manner of a sprite list: its swatch, its name, what it shows and a switch that hides it.
 * @param props - The layer's name, swatch, detail and switch.
 * @returns The card.
 */
function LayerCard(props: LayerCardProps): ReactElement {
  return (
    <Card p="xs" radius="md" withBorder>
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
    </Card>
  );
}

/**
 * The legend of the picture and the switch of each layer: the cells (patches) and each layer of free motes (agents) as a card with its swatch and how many of its motes the slice shows. Each switch is a checkbox, so the keyboard and a screen reader reach it, and the counts are plain text.
 * @param props - The layers, the latest marks, the view and the change handler.
 * @returns The panel.
 */
export function LayerPanel(props: LayerPanelProps): ReactElement {
  const { agentLayers, cells, drawn, onChange, view } = props;

  return (
    <Stack aria-label="Layers" gap="xs" role="group">
      <Text c="dimmed" fw={700} size="xs" tt="uppercase">
        Patches
      </Text>
      <LayerCard
        checked={view.cells}
        detail={undefined}
        label={cells.label}
        onChange={(checked) => {
          onChange({ ...view, cells: checked });
        }}
        swatch={
          <span className={cellsSwatch} style={{ background: paletteSwatch(cells.palette) }} />
        }
      />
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
          const marks = drawn.find((entry) => entry.index === index)?.marks;

          return (
            <LayerCard
              checked={!hidden}
              detail={agentSummary(spec, marks, hidden)}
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
