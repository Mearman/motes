import { Group, NativeSelect, Slider, Stack, Text } from "@mantine/core";
import { useId } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import type { ViewOptions } from "@mearman/motes/web";

/** The properties of the slice controls. */
interface SliceControlsProps {
  /** The number of cells along each lattice axis. */
  readonly sizes: readonly number[];
  /** The current view. */
  readonly view: ViewOptions;
  /** Called with the new view. */
  readonly onChange: (view: ViewOptions) => void;
}

const AXIS_NAMES: readonly string[] = ["x", "y", "z", "w"];

function axisName(index: number): string {
  return AXIS_NAMES[index] ?? `axis ${String(index + 1)}`;
}

/** The viewer steps on the arrow keys anywhere on its page; a key meant for a slider stops at the slider. */
function keepKey(event: KeyboardEvent): void {
  event.stopPropagation();
}

/**
 * Chooses which two axes of a lattice of more than two dimensions are drawn, and where the picture cuts through each of the others.
 * @param props - The axis sizes, the view and the change handler.
 * @returns The controls, or nothing for a lattice of one or two dimensions.
 */
export function SliceControls(props: SliceControlsProps): ReactElement | undefined {
  const { onChange, sizes, view } = props;
  const positionId = useId();
  if (sizes.length <= 2) {
    return undefined;
  }
  const [across, down] = view.axes;
  const axisOptions = sizes.map((_, index) => ({ label: axisName(index), value: String(index) }));

  return (
    <Stack gap="sm">
      <Group gap="sm" grow>
        <NativeSelect
          data={axisOptions}
          label="Horizontal axis"
          onChange={(event) => {
            onChange({ ...view, axes: [Number(event.currentTarget.value), down] });
          }}
          size="xs"
          value={String(across)}
        />
        <NativeSelect
          data={axisOptions}
          label="Vertical axis"
          onChange={(event) => {
            onChange({ ...view, axes: [across, Number(event.currentTarget.value)] });
          }}
          size="xs"
          value={String(down)}
        />
      </Group>
      {sizes.map((size, index) => {
        if (index === across || index === down) {
          return undefined;
        }
        const position = view.fixed[index] ?? 0;
        const labelId = `${positionId}-${String(index)}`;

        return (
          <Stack gap={4} key={axisName(index)}>
            <Group justify="space-between">
              <Text fw={600} id={labelId} size="sm">
                Position along {axisName(index)}
              </Text>
              <Text
                c="dimmed"
                ff="monospace"
                size="xs"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {position} / {size - 1}
              </Text>
            </Group>
            <Slider
              max={size - 1}
              min={0}
              onChange={(next) => {
                onChange({
                  ...view,
                  fixed: view.fixed.map((entry, at) => (at === index ? next : entry)),
                });
              }}
              onKeyDown={keepKey}
              size="sm"
              thumbLabel={`Position along ${axisName(index)}`}
              value={position}
            />
          </Stack>
        );
      })}
    </Stack>
  );
}
