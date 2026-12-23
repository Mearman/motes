import {
  Badge,
  Button,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import type { ReactElement } from "react";
import type { SegmentFrame } from "@mearman/motes-wasm";
import { CUTAWAY_MODES, TOPOPOLIS_CLIMATE_NAMES } from "@mearman/motes/web";
import type { CutawayMode, TopopolisInfo, ViewOptions } from "@mearman/motes/web";
import * as classes from "./segment-navigator.css.ts";

/** Props for {@link SegmentNavigator}. */
export interface SegmentNavigatorProps {
  readonly topopolis: TopopolisInfo;
  readonly view: ViewOptions;
  readonly segmentFrame: SegmentFrame | undefined;
  readonly onChange: (view: ViewOptions) => void;
  readonly onSimulateSegment: (segment: number) => void;
}

const STRAND_COUNT = 3;
const DAY_THRESHOLD = 0.5;
const STRAND_VALUES = ["0", "1", "2"] as const;
const CUTAWAY_LABELS: Readonly<Record<CutawayMode, string>> = {
  cutaway: "Cutaway",
  exterior: "Exterior",
  interior: "Interior",
};

/**
 * Pure UI controls for browsing all 1.8M segments along the 3-strand torus knot, switching cutaway shells, jumping to spin-transfer docks, or promoting a viewed segment to simulation focus.
 * @param props - Topopolis metadata, view state, segment snapshot, and callbacks.
 * @returns The segment navigator section.
 */
export function SegmentNavigator(props: SegmentNavigatorProps): ReactElement {
  const { onChange, onSimulateSegment, segmentFrame, topopolis, view } = props;
  const maxSegment = Math.max(0, topopolis.segments - 1);
  const rawViewed = view.segment ?? topopolis.focusSegment ?? 0;
  const viewedSegment = Math.min(maxSegment, Math.max(0, Math.trunc(rawViewed)));
  const cutaway: CutawayMode = view.cutaway ?? "cutaway";
  const strandLength = Math.max(1, Math.floor(topopolis.segments / STRAND_COUNT));
  const currentStrand = Math.min(STRAND_COUNT - 1, Math.floor(viewedSegment / strandLength));

  const setSegment = (next: number): void => {
    const clamped = Math.min(maxSegment, Math.max(0, Math.trunc(next)));
    onChange({
      ...view,
      fixed: view.fixed.map((value, index) => (index === 0 ? clamped : value)),
      segment: clamped,
    });
  };

  const { focusSegment } = topopolis;
  // Every segment is simulated alike when none is the focus.
  const simulated = focusSegment === undefined || viewedSegment === focusSegment;
  const landmarkOptions: { label: string; value: string }[] =
    focusSegment === undefined
      ? []
      : [
          {
            label: `Focus (seg ${focusSegment.toLocaleString("en-GB")})`,
            value: String(focusSegment),
          },
        ];
  const seenValues = new Set<string>(landmarkOptions.map(({ value }) => value));
  for (const [index, dockSegment] of topopolis.dockSegments.entries()) {
    const value = String(dockSegment);
    if (!seenValues.has(value)) {
      seenValues.add(value);
      landmarkOptions.push({
        label: `Dock ${String(index + 1)} (seg ${dockSegment.toLocaleString("en-GB")})`,
        value,
      });
    }
  }

  const zone = segmentFrame?.climateZone;
  const climate =
    zone === undefined ? undefined : (TOPOPOLIS_CLIMATE_NAMES[zone] ?? `Zone ${String(zone + 1)}`);

  return (
    <Stack aria-label="Topopolis segment" className={classes.panel} component="section" gap="xs">
      <Group justify="space-between">
        <Text fw={600} size="xs">
          Segment navigator
        </Text>
        <Badge size="xs" variant={simulated ? "filled" : "light"}>
          {simulated ? "Simulated" : "Viewed"}
        </Badge>
      </Group>
      <NumberInput
        allowDecimal={false}
        allowNegative={false}
        aria-label="Segment"
        clampBehavior="strict"
        label="Segment"
        max={maxSegment}
        min={0}
        onChange={(value) => {
          if (typeof value === "number" && Number.isFinite(value)) {
            setSegment(value);
          }
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
        }}
        size="xs"
        value={viewedSegment}
      />
      <SegmentedControl
        aria-label="Strand"
        data={STRAND_VALUES.map((value) => ({
          label: `Strand ${String(Number(value) + 1)}`,
          value,
        }))}
        fullWidth
        onChange={(value) => {
          const nextStrand = Number(value);
          if (Number.isInteger(nextStrand)) {
            setSegment(nextStrand * strandLength + (viewedSegment % strandLength));
          }
        }}
        size="xs"
        value={String(currentStrand)}
      />
      <SegmentedControl
        aria-label="Cutaway mode"
        data={CUTAWAY_MODES.map((entry) => ({ label: CUTAWAY_LABELS[entry], value: entry }))}
        fullWidth
        onChange={(value) => {
          const chosen = CUTAWAY_MODES.find((entry) => entry === value);
          if (chosen !== undefined) {
            onChange({ ...view, cutaway: chosen });
          }
        }}
        size="xs"
        value={cutaway}
      />
      {landmarkOptions.length === 0 ? undefined : (
        <Select
          allowDeselect={false}
          aria-label="Landmark"
          data={landmarkOptions}
          label="Landmark"
          onChange={(value) => {
            if (value !== null) {
              setSegment(Number(value));
            }
          }}
          size="xs"
          value={seenValues.has(String(viewedSegment)) ? String(viewedSegment) : null}
        />
      )}
      {segmentFrame === undefined ? undefined : (
        <Group gap={4} wrap="wrap">
          <Badge size="xs" variant="outline">
            Strand {segmentFrame.strand + 1}
          </Badge>
          {climate === undefined ? undefined : (
            <Badge size="xs" variant="outline">
              {climate}
            </Badge>
          )}
          {segmentFrame.dayPhase === undefined ? undefined : (
            <Badge size="xs" variant="outline">
              {segmentFrame.dayPhase > DAY_THRESHOLD ? "Day" : "Night"}
            </Badge>
          )}
        </Group>
      )}
      {topopolis.focusParameter === undefined ? undefined : (
        <Button
          disabled={simulated}
          onClick={() => {
            onSimulateSegment(viewedSegment);
          }}
          size="compact-xs"
          variant="light"
        >
          Simulate this segment
        </Button>
      )}
    </Stack>
  );
}
