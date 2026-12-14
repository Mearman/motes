import {
  ActionIcon,
  Button,
  Group,
  Popover,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Switch,
  Text,
  Tooltip,
} from "@mantine/core";
import IconPlayerPauseFilled from "@tabler/icons-react/icons/IconPlayerPauseFilled";
import IconPlayerPlayFilled from "@tabler/icons-react/icons/IconPlayerPlayFilled";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { defaultCamera } from "@mearman/motes/web";
import type { ViewMode, ViewOptions, WorldView } from "@mearman/motes/web";
import { axisName, heldAxes, modeLabel } from "./view-model.ts";

/** The properties of the view controls. */
export interface WorldControlsProps {
  /** The modes the space offers, the preferred first. */
  readonly modes: readonly ViewMode[];
  /** The cells along each lattice axis, or an empty list. */
  readonly sizes: readonly number[];
  /** The view, fitted to the system. */
  readonly view: ViewOptions;
  /**
   * Called with the new view.
   * @param view - The view.
   */
  readonly onChange: (view: ViewOptions) => void;
  /** Whether the browser can draw in three dimensions; when not, only the slice is offered. */
  readonly drawable: boolean;
  /** Whether to draw one short strip (the mode, the fourth axis and a menu of the rest) for a narrow screen, instead of the whole panel. */
  readonly compact?: boolean;
}

/** The widths at which the view controls become a strip under the picture: below a phone's 480 pixels, where the panel for them leaves no height for them. */
export const COMPACT_QUERY = "(max-width: 30em)";
/** How long each position of the fourth axis shows while it plays. */
const PLAY_STEP_MS = 600;
const BOX_AXES = 3;
/** The width of the menu of axes and cut in the compact strip, in pixels: three axis selects across, as the panel holds them. */
const POPOVER_WIDTH_PX = 300;

function isBoxMode(mode: ViewMode): boolean {
  return mode === "volume3d" || mode === "volume4d";
}

/**
 * The view for a mode the user switched to: the first three axes and the mode's camera, or the slice.
 * @param mode - The mode.
 * @param current - The view's three-dimensional part, kept when only the mode changes between box modes.
 * @returns The three-dimensional part, or `undefined` for the slice.
 */
function switchedWorld(mode: ViewMode, current: WorldView | undefined): WorldView | undefined {
  if (mode === "slice") {
    return undefined;
  }
  if (current !== undefined && isBoxMode(current.mode) && isBoxMode(mode)) {
    return { ...current, mode };
  }

  return { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode };
}

/**
 * Chooses how the system is drawn: the mode, the three drawn axes of a box, a slider per held axis (playing through the fourth axis of a hypercube), the clip plane and a camera reset.
 * @param props - The modes, the axis sizes, the view and the change handler.
 * @returns The controls, or nothing when the space has only the slice.
 */
export function WorldControls(props: WorldControlsProps): ReactElement | undefined {
  const { compact = false, drawable, modes, onChange, sizes, view } = props;
  const world = view.world;
  const [playing, setPlaying] = useState(false);
  const showBoxControls = world !== undefined && isBoxMode(world.mode);
  const held = showBoxControls ? heldAxes(sizes.length, world.axes) : [];
  const [player] = held;
  const playerSize = player === undefined ? 0 : (sizes[player] ?? 0);

  useEffect(() => {
    if (!playing || player === undefined || world?.mode !== "volume4d") {
      return undefined;
    }
    const timer = setInterval(() => {
      onChange({
        ...view,
        fixed: view.fixed.map((value, axis) =>
          axis === player ? (value + 1) % playerSize : value,
        ),
      });
    }, PLAY_STEP_MS);

    return () => {
      clearInterval(timer);
    };
  }, [onChange, player, playerSize, playing, view, world?.mode]);

  const offered = drawable ? modes : modes.filter((mode) => mode === "slice");
  if (offered.length <= 1 && world === undefined) {
    return undefined;
  }
  const sphere = modes.includes("globe");
  const setWorld = (next: WorldView | undefined): void => {
    onChange({ ...view, world: next });
  };
  const axisOptions = sizes.map((_, axis) => ({ label: axisName(axis), value: String(axis) }));
  const clip = world?.clip;

  const modeControl = (
    <SegmentedControl
      aria-label="View mode"
      data={offered.map((mode) => ({ label: modeLabel(mode, sphere), value: mode }))}
      fullWidth={!compact}
      onChange={(value) => {
        const mode = offered.find((entry) => entry === value);
        if (mode !== undefined) {
          setPlaying(false);
          setWorld(switchedWorld(mode, world));
        }
      }}
      size="xs"
      value={world?.mode ?? "slice"}
    />
  );
  const axisSelects = showBoxControls ? (
    <Group gap="xs" grow>
      {(["Across", "Up", "In depth"] as const).map((label, slot) => (
        <Select
          allowDeselect={false}
          data={axisOptions}
          key={label}
          label={label}
          onChange={(value) => {
            if (value === null) {
              return;
            }
            const chosen = Number(value);
            const axes = [...world.axes];
            const previous = axes[slot] ?? chosen;
            // Choosing an axis already drawn swaps the two, so the three stay different.
            const other = axes.indexOf(chosen);
            if (other >= 0) {
              axes[other] = previous;
            }
            axes[slot] = chosen;
            const [a = 0, b = 1, c = 2] = axes;
            setWorld({ ...world, axes: [a, b, c] });
          }}
          size="xs"
          value={String(world.axes[slot] ?? slot)}
        />
      ))}
    </Group>
  ) : undefined;
  const heldSliders = (axes: readonly number[]): ReactElement[] =>
    axes.map((axis) => {
      const size = sizes[axis] ?? 1;
      const position = view.fixed[axis] ?? 0;
      const isPlayer = axis === player && world?.mode === "volume4d";

      return (
        <Stack gap={0} key={axisName(axis)}>
          <Group justify="space-between" wrap="nowrap">
            <Text size="xs">Position along {axisName(axis)}</Text>
            <Group gap="xs" wrap="nowrap">
              <Text
                c="dimmed"
                ff="monospace"
                size="xs"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {position} / {size - 1}
              </Text>
              {isPlayer ? (
                <Tooltip label={playing ? "Pause the fourth axis" : "Play through the fourth axis"}>
                  <ActionIcon
                    aria-label={playing ? "Pause the fourth axis" : "Play through the fourth axis"}
                    onClick={() => {
                      setPlaying(!playing);
                    }}
                    size="sm"
                  >
                    {playing ? (
                      <IconPlayerPauseFilled size={14} />
                    ) : (
                      <IconPlayerPlayFilled size={14} />
                    )}
                  </ActionIcon>
                </Tooltip>
              ) : undefined}
            </Group>
          </Group>
          <Slider
            thumbLabel={`Position along ${axisName(axis)}`}
            label={null}
            max={size - 1}
            min={0}
            onChange={(value) => {
              onChange({
                ...view,
                fixed: view.fixed.map((entry, at) => (at === axis ? value : entry)),
              });
            }}
            size="sm"
            step={1}
            value={position}
          />
        </Stack>
      );
    });
  const cutControls = showBoxControls ? (
    <Stack gap={4}>
      <Switch
        checked={clip !== undefined}
        label="Cut away part of the box"
        onChange={(event) => {
          const axis = BOX_AXES - 1;
          const size = sizes[world.axes[axis] ?? 0] ?? 1;
          setWorld({
            ...world,
            clip: event.currentTarget.checked
              ? { axis, position: Math.floor((size - 1) / 2) }
              : undefined,
          });
        }}
        size="xs"
      />
      {clip === undefined ? undefined : (
        <>
          <SegmentedControl
            aria-label="Cut along"
            data={world.axes.map((axis, slot) => ({
              label: axisName(axis),
              value: String(slot),
            }))}
            onChange={(value) => {
              const axis = Number(value);
              const size = sizes[world.axes[axis] ?? 0] ?? 1;
              setWorld({
                ...world,
                clip: { axis, position: Math.min(clip.position, size - 1) },
              });
            }}
            size="xs"
            value={String(clip.axis)}
          />
          <Slider
            thumbLabel="Last position kept"
            label={(value) => `${axisName(world.axes[clip.axis] ?? 0)} ≤ ${String(value)}`}
            max={(sizes[world.axes[clip.axis] ?? 0] ?? 1) - 1}
            min={0}
            onChange={(position) => {
              setWorld({ ...world, clip: { ...clip, position } });
            }}
            size="sm"
            step={1}
            value={clip.position}
          />
        </>
      )}
    </Stack>
  ) : undefined;
  const resetCamera =
    world === undefined ? undefined : (
      <Button
        onClick={() => {
          setWorld({ ...world, camera: defaultCamera(world.mode) });
        }}
        size="compact-sm"
        variant="default"
      >
        Reset camera
      </Button>
    );

  if (compact) {
    // One strip under the picture: the mode, the axis that plays, and a menu holding the rest (a globe, orbital, or topopolis view has only its camera reset, so no menu), so the picture keeps its height on a phone.
    const [first, ...others] = held;

    return (
      <Stack aria-label="View" component="section" gap="xs">
        <Group gap="xs" justify="space-between" wrap="nowrap">
          {modeControl}
          {world !== undefined && !isBoxMode(world.mode) ? resetCamera : undefined}
          {showBoxControls ? (
            <Popover position="top-end" shadow="md" width={POPOVER_WIDTH_PX} withArrow>
              <Popover.Target>
                <Button aria-label="Axes and cut" size="compact-sm" variant="default">
                  Axes and cut
                </Button>
              </Popover.Target>
              <Popover.Dropdown>
                <Stack gap="xs">
                  {axisSelects}
                  {heldSliders(others)}
                  {cutControls}
                  {resetCamera}
                </Stack>
              </Popover.Dropdown>
            </Popover>
          ) : undefined}
        </Group>
        {world === undefined || first === undefined ? undefined : heldSliders([first])}
      </Stack>
    );
  }

  return (
    <Stack aria-label="View" component="section" gap="xs">
      <Text c="dimmed" fw={700} size="xs" tt="uppercase">
        View
      </Text>
      {modeControl}
      {axisSelects}
      {heldSliders(held)}
      {cutControls}
      {resetCamera}
    </Stack>
  );
}
