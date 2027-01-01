import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  CloseButton,
  Group,
  Progress,
  Skeleton,
  Slider,
  Stack,
  Text,
  Title,
  Tooltip,
  VisuallyHidden,
} from "@mantine/core";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconCode from "@tabler/icons-react/icons/IconCode";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconCrosshair from "@tabler/icons-react/icons/IconCrosshair";
import IconDice5 from "@tabler/icons-react/icons/IconDice5";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconPlayerPause from "@tabler/icons-react/icons/IconPlayerPause";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconPlayerSkipBack from "@tabler/icons-react/icons/IconPlayerSkipBack";
import IconPlayerTrackNext from "@tabler/icons-react/icons/IconPlayerTrackNext";
import IconPlayerTrackPrev from "@tabler/icons-react/icons/IconPlayerTrackPrev";
import { useElementSize } from "@mantine/hooks";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode, RefObject } from "react";
import type { AgentLayerSpec } from "@mearman/motes-wasm";
import type { ViewedModel } from "../runtime/printed.ts";
import type { FrameResponse, LayerInfo, ViewOptions } from "@mearman/motes/web";
import { overlayLabel } from "../agent-summary.ts";
import { hexShape, squareShape } from "../model/picture-shape.ts";
import { SEED_LIMITS } from "../number-entry.ts";
import { percentDone } from "../percent-done.ts";
import { useLayout } from "../workbench/layout.tsx";
import { copyText } from "../workbench/copy-text.ts";
import { InSlot, RUN_SLOT } from "../workbench/slots.tsx";
import { askForFailure, useFailureMarked } from "../workbench/trace-store.ts";
import { touchTarget } from "../workbench/workbench.css.ts";
import { labelBefore } from "../theme/floating.css.ts";
import { AgentCanvas } from "./agent-canvas.tsx";
import { CellPicker } from "./cell-picker.tsx";
import { MetricsPlot } from "./metrics-plot.tsx";
import { NumberEntryField } from "./number-entry-field.tsx";
import { failureText } from "./pages.css.ts";
import { plotHeight, STAGE_PLOT_CHROME_PX } from "./plot-sizes.ts";
import { HexCanvas } from "./hex-canvas.tsx";
import { PixelCanvas } from "./pixel-canvas.tsx";
import { LoadingLabel } from "./states.tsx";
import { readoutText } from "./world-view/view-model.ts";
import type { Readout } from "./world-view/view-model.ts";
import {
  canvasArea,
  digest,
  digestPending,
  metricKey,
  metricPill,
  metricsStrip,
  metricVal,
  playButton,
  playLabel,
  playWord,
  readoutBar,
  readoutLine,
  readoutMark,
  seedField,
  seekProgress,
  speedGroup,
  speedSlider,
  speedValue,
  stage,
  stageBody,
  stageBodyLayout,
  stageHeader,
  stagePlot,
  stagePlotFigure,
  stageSide,
  summary as summaryClass,
  summaryRow,
  summaryToggle,
  tickGroup,
  tickLabel,
  tickSlider,
  tickValue,
  toolbar,
  toolbarDivider,
  transport,
  waitingWorld,
  worldArea,
  worldFrame,
  worldSide,
} from "./stage.css.ts";

/** Ticks per second the speed slider offers. */
export const SPEED = { default: 20, max: 240, min: 1 } as const;
/** The length of a digest, in hexadecimal digits. */
const DIGEST_LENGTH = 16;
/** What the hidden digest row holds before the first frame, as long as a digest so the row is as wide as it will be. */
const PENDING_DIGEST = "0".repeat(DIGEST_LENGTH);
/** The words of the play button, which holds the room of the wider whichever it shows. */
const PLAY_WORDS = ["Play", "Pause"] as const;

/** What builds a stopped model again, and so gives Play and Step back. */
const REBUILD =
  "Play and Step come back once the model is built again, which an edit of its source, another seed or another parameter value does at once.";

const ICON = 18;
const SMALL_ICON = 14;
/** The lines the model's summary takes under its name, with a button that shows it whole when they cut it short; the whole of it is also the inspector's first line. */
const SUMMARY_LINES = 2;
const PRECISION = 4;

/**
 * A metric's value as the strip shows it: a whole number with separators, otherwise four significant digits.
 * @param value - The value.
 * @returns The text.
 */
export function formatMetric(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString("en-GB") : value.toPrecision(PRECISION);
}

/**
 * The speed in words.
 * @param speed - How many ticks a second.
 * @returns For example "20 ticks per second".
 */
function ticksPerSecond(speed: number): string {
  return `${String(speed)} ${speed === 1 ? "tick" : "ticks"} per second`;
}

/** The viewer plays and steps on the space bar and the arrow keys anywhere on its page; a key meant for a control stops at the control. */
function keepKey(event: KeyboardEvent): void {
  event.stopPropagation();
}

/** What the stage shows: the model, its latest frame and what it is drawn with. */
export interface StageState {
  readonly model: ViewedModel;
  readonly frame: FrameResponse | undefined;
  /** The cell layer drawn, once the system is built. */
  readonly layer: LayerInfo | undefined;
  /** Whether the layer drawn is on a hexagonal lattice, whose slice is drawn as hexagons. */
  readonly hexagonal: boolean;
  readonly agentLayers: readonly AgentLayerSpec[];
  readonly view: ViewOptions;
  readonly error: string | undefined;
  /** Whether the error is that the model did not start, so a picture there is of a version of it that built before. */
  readonly startFailed: boolean;
  /** The tick the run stopped at with that error, or undefined for a model that did not build or a worker that failed. */
  readonly stoppedAt: number | undefined;
  /** Whether the run can go no further than the tick shown, since it stopped there or was never built. */
  readonly stuck: boolean;
  /** How far a move to a tick has got, or undefined when none is under way. */
  readonly seeking: { readonly tick: number; readonly target: number } | undefined;
  /** What the stage waits for before the first frame. */
  readonly waiting: string;
  readonly playing: boolean;
  readonly speed: number;
  readonly seed: number;
  /** Why the world is shown as a slice although its space offers a 3D view, or undefined when it is not. */
  readonly fallback: string | undefined;
  /** What the last pick found, read out under the world, or undefined where nothing is picked or the 3D view reads it out over its drawing. */
  readonly readout: Readout | undefined;
  /** The world drawn in three dimensions (a box or a globe), drawn in place of the slice when the view asks for one. */
  readonly worldView: ReactNode;
  /** What stands beside the model's name: the button that keeps it in My models, or that it is kept there. */
  readonly beside: ReactNode;
  /** The strip that chooses the world's view, drawn under it where the panel for it is out of reach (a phone), or nothing. */
  readonly worldControls: ReactNode;
}

/** What a world drawn after a later version of its model did not start is. */
const EARLIER = "from the last version of the model that built";

/** What the stage's controls do. */
export interface StageActions {
  readonly togglePlay: () => void;
  readonly step: () => void;
  readonly back: () => void;
  readonly seek: (tick: number) => void;
  /** Ends a move to a tick where it has got to. */
  readonly stopSeek: () => void;
  readonly setSpeed: (speed: number) => void;
  readonly setSeed: (seed: number) => void;
  readonly reroll: () => void;
  readonly copyLink: () => void;
  /** Clears the inspected cell or agent readout. */
  readonly clearReadout: () => void;
  /** Asks for the cell at an entry of the frame's picture, for the inspector. */
  readonly pickCell: (entry: number) => void;
}

/** The properties of {@link Stage}. */
interface StageProps {
  readonly state: StageState;
  readonly actions: StageActions;
  /** The cell canvas, which the agent overlay and the pointer read the picture's place from. */
  readonly cells: RefObject<HTMLCanvasElement | null>;
}

/**
 * What a screen reader is told of a long run to a tick: that it is under way and, once, how it ended. The ticks between are left to the bar, which would otherwise be read out at every report.
 * @param seeking - The run under way, or undefined.
 * @param tick - The tick drawn, or undefined before the first frame.
 * @returns The words, empty before any run.
 */
function useRunSaid(seeking: StageState["seeking"], tick: number | undefined): string {
  const [run, setRun] = useState<{ readonly target: number; readonly ended?: number }>();
  if (seeking !== undefined) {
    if (run?.target !== seeking.target || run.ended !== undefined) {
      setRun({ target: seeking.target });
    }
  } else if (run !== undefined && run.ended === undefined && tick !== undefined) {
    setRun({ ended: tick, target: run.target });
  }
  if (run === undefined) {
    return "";
  }
  if (run.ended === undefined) {
    return `Running to tick ${run.target.toLocaleString("en-GB")}.`;
  }

  return `${run.ended === run.target ? "Reached" : "Stopped at"} tick ${run.ended.toLocaleString("en-GB")}.`;
}

/** What {@link SeekProgress} shows and does. */
interface SeekProgressProps {
  readonly seeking: NonNullable<StageState["seeking"]>;
  readonly onStop: () => void;
  /** Set when the progress goes while its button has the focus, which then needs another place. */
  readonly focusLost: RefObject<boolean>;
}

/**
 * How far a long run to a tick has got, and the button that ends it there: a link can open a model at a tick that takes a long time to reach.
 * @param props - The ticks and what stops the run.
 * @returns The bar.
 */
function SeekProgress(props: SeekProgressProps): ReactElement {
  const { target, tick } = props.seeking;
  const { focusLost } = props;
  const stop = useRef<HTMLButtonElement>(null);
  // Read before the button leaves the page, whether it was pressed or the run ended by itself: once it has left, the focus is on the body.
  useLayoutEffect(() => {
    const button = stop.current;

    return () => {
      focusLost.current = button === document.activeElement;
    };
  }, [focusLost]);

  return (
    <Group className={seekProgress} data-testid="seek-progress" gap="xs" wrap="nowrap">
      <Stack flex={1} gap={4} miw={0}>
        <Text size="sm">
          Running to tick {target.toLocaleString("en-GB")}: tick {tick.toLocaleString("en-GB")}{" "}
          reached.
        </Text>
        <Progress.Root size="sm">
          <Progress.Section aria-label="Ticks run" value={percentDone(tick, target)} />
        </Progress.Root>
      </Stack>
      <Button onClick={props.onStop} ref={stop} size="xs" variant="default">
        Stop here
      </Button>
    </Group>
  );
}

/**
 * The run controls, in the manner of a player: play or pause, step back and forward, back to the start, the tick scrubber, the speed, the seed and the link. Every control the model needs is here, in one bar above the world.
 * @param props - The stage's state and actions.
 * @returns The toolbar.
 */
function RunControls(
  props: Omit<StageProps, "cells"> & { readonly ref: RefObject<HTMLDivElement | null> },
): ReactElement {
  const { actions, ref, state } = props;
  // Before the first frame the only tick there is is the one a run to a later tick has reached.
  const tick = state.frame?.tick ?? state.seeking?.tick ?? 0;
  const furthest = Math.max(state.frame?.ticks.at(-1) ?? 0, tick, 1);
  // Until the worker has sent the first frame there is no model to play, step or seek, and a click goes to a worker that drops it: the controls that act on the model are disabled and say why, rather than looking usable.
  const idle = state.frame === undefined;
  // A model that did not build has no other tick to go to either, though the frame drawn before the edit that broke it stays.
  const unbuilt = idle || (state.error !== undefined && state.stoppedAt === undefined);
  const reasonId = useId();
  const describedBy = unbuilt || state.stuck ? reasonId : undefined;
  let reason: string | undefined;
  if (state.error !== undefined && (unbuilt || state.stuck)) {
    reason = state.startFailed
      ? `The run controls are unavailable because the model did not start. ${REBUILD}`
      : `The model stopped at this tick and cannot go on. ${REBUILD}`;
  } else if (idle) {
    reason =
      state.seeking === undefined
        ? "The run controls are unavailable until the model is built."
        : "The run controls are unavailable until the run to the tick ends or is stopped.";
  }

  return (
    <div aria-label="Run controls" className={toolbar} ref={ref} role="toolbar">
      {reason === undefined ? undefined : <VisuallyHidden id={reasonId}>{reason}</VisuallyHidden>}
      <Group className={transport} gap={4} wrap="nowrap">
        <Button
          leftSection={
            state.playing ? (
              <IconPlayerPause aria-hidden size={ICON} />
            ) : (
              <IconPlayerPlay aria-hidden size={ICON} />
            )
          }
          aria-describedby={describedBy}
          aria-label={state.playing ? "Pause" : "Play"}
          className={playButton}
          disabled={idle || state.stuck}
          onClick={actions.togglePlay}
          size="sm"
          variant={state.playing ? "light" : "filled"}
        >
          <span className={playLabel}>
            {PLAY_WORDS.map((word) => (
              <span
                aria-hidden
                className={playWord}
                data-current={word === (state.playing ? "Pause" : "Play")}
                key={word}
              >
                {word}
              </span>
            ))}
          </span>
        </Button>
        <Tooltip label="Back to tick 0">
          <ActionIcon
            aria-describedby={describedBy}
            aria-label="Back to tick 0"
            color="gray"
            disabled={unbuilt}
            onClick={() => {
              actions.seek(0);
            }}
            size="lg"
          >
            <IconPlayerSkipBack aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Back one tick (left arrow)">
          <ActionIcon
            aria-describedby={describedBy}
            aria-label="Back one tick"
            color="gray"
            disabled={unbuilt}
            onClick={actions.back}
            size="lg"
          >
            <IconPlayerTrackPrev aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Step forward one tick (right arrow)">
          <ActionIcon
            aria-describedby={describedBy}
            aria-label="Step"
            color="gray"
            disabled={idle || state.stuck}
            onClick={actions.step}
            size="lg"
          >
            <IconPlayerTrackNext aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
      </Group>
      <span aria-hidden className={toolbarDivider} />
      {/* It wraps for what the seed takes, said on a line of its own under it. */}
      <Group gap={4}>
        <NumberEntryField
          aria-label="Seed"
          className={seedField}
          leftSection={
            <Text c="dimmed" component="span" size="xs">
              Seed
            </Text>
          }
          leftSectionWidth={42}
          limits={SEED_LIMITS}
          onValue={actions.setSeed}
          size="sm"
          subject="The seed"
          value={state.seed}
        />
        <Tooltip label="Pick a random seed">
          <ActionIcon aria-label="Reroll the seed" color="gray" onClick={actions.reroll} size="lg">
            <IconDice5 aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Copy a link that reopens this world at this tick">
          <ActionIcon aria-label="Copy link" color="gray" onClick={actions.copyLink} size="lg">
            <IconLink aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
      </Group>
      <span aria-hidden className={toolbarDivider} />
      <div className={tickGroup}>
        <Text c="dimmed" className={tickLabel} component="span" size="xs">
          Tick
        </Text>
        <Text className={tickValue} component="span" size="xs">
          {tick.toLocaleString("en-GB")}
        </Text>
        <Slider
          className={tickSlider}
          disabled={unbuilt}
          label={(value) => `Tick ${String(value)}`}
          max={furthest}
          min={0}
          onChange={actions.seek}
          onKeyDown={keepKey}
          size="sm"
          thumbLabel="Tick"
          {...(unbuilt ? { thumbProps: { "aria-describedby": reasonId } } : {})}
          value={tick}
        />
      </div>
      <Group className={speedGroup} gap={6} wrap="nowrap">
        <Text c="dimmed" component="span" size="xs">
          Speed
        </Text>
        <Text className={speedValue} component="span" size="xs">
          {state.speed}/s
        </Text>
        <Slider
          className={speedSlider}
          classNames={{ label: labelBefore }}
          label={ticksPerSecond}
          max={SPEED.max}
          min={SPEED.min}
          onChange={actions.setSpeed}
          onKeyDown={keepKey}
          size="sm"
          thumbLabel="Speed"
          thumbValueText={() => ticksPerSecond(state.speed)}
          value={state.speed}
        />
      </Group>
    </div>
  );
}

/** The properties of {@link ModelSummary}. */
interface ModelSummaryProps {
  /** The summary's text. */
  readonly text: string;
}

/**
 * The model's summary under its name, cut to its lines; where that cuts it short, a button shows it whole and cuts it again.
 * @param props - The summary.
 * @returns The summary and, when it is cut short, its button.
 */
function ModelSummary(props: ModelSummaryProps): ReactElement {
  const { text } = props;
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  // Whether the lines cut the text short depends on the width it is laid out in, so it is read again whenever the row's box changes size; while it shows whole it is not cut, so the button stays to cut it again. The row is watched rather than the text because the button's appearing narrows the text, and the text is measured in the next frame rather than in the observer's callback: reading its heights there forces a layout while the observer delivers, which WebKit reports as a ResizeObserver loop when the page is still settling.
  useEffect(() => {
    if (row === null) {
      return undefined;
    }
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const element = textRef.current;
        if (element !== null && element.dataset.whole === undefined) {
          setCut(element.scrollHeight > element.clientHeight);
        }
      });
    });
    observer.observe(row);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [row]);

  return (
    // The button shares the summary's line, so its appearing once the summary is measured moves nothing below.
    <div className={summaryRow} ref={setRow}>
      <Text
        c="dimmed"
        data-whole={whole ? "" : undefined}
        {...(whole ? {} : { className: summaryClass, lineClamp: SUMMARY_LINES })}
        ref={textRef}
        size="sm"
        title={text}
      >
        {text}
      </Text>
      {cut ? (
        <Anchor
          aria-expanded={whole}
          aria-label={whole ? "Show less of the summary" : "Show more of the summary"}
          className={summaryToggle}
          component="button"
          onClick={() => {
            setWhole(!whole);
          }}
          size="sm"
          type="button"
        >
          {whole ? "Show less" : "Show more"}
        </Anchor>
      ) : undefined}
    </div>
  );
}

/** The properties of {@link StagePlot}. */
interface StagePlotProps {
  readonly frame: FrameResponse | undefined;
}

/**
 * The plot in the stage's spare height: drawn only while no Plots panel shows the same plot and the whole of it fits the height left, never cut short.
 * @param props - The frame whose history is drawn.
 * @returns The stage's plot area.
 */
function StagePlot(props: StagePlotProps): ReactElement {
  const { frame } = props;
  const layout = useLayout();
  const { height, ref } = useElementSize();
  const drawn =
    frame !== undefined &&
    frame.ticks.length > 0 &&
    !layout.shown.has("plots") &&
    height >= plotHeight(Object.keys(frame.series).length) + STAGE_PLOT_CHROME_PX;

  return (
    <div className={stagePlot} ref={ref}>
      {drawn ? (
        <div className={stagePlotFigure}>
          <MetricsPlot compact series={frame.series} ticks={frame.ticks} />
        </div>
      ) : undefined}
    </div>
  );
}

/**
 * What the picture shows, for people who cannot see it.
 * @param layer - The layer drawn.
 * @param frame - The frame.
 * @param shown - The view, which may hide the cells, and whether the frame is of an earlier version of the model.
 * @returns The words.
 */
function pictureLabel(
  layer: LayerInfo,
  frame: FrameResponse,
  shown: Pick<StageState, "view"> & { readonly stale: boolean },
): string {
  const drawn =
    layer.ground === undefined || frame.ground === undefined
      ? layer.label
      : `${layer.label} over ${layer.ground.label}`;
  const words = `${shown.view.cells ? drawn : "Patches hidden"} at tick ${String(frame.tick)}`;

  return shown.stale ? `${words}, ${EARLIER}` : words;
}

/**
 * The stage: the world drawn as large as the area allows keeping its shape (as a slice, or as a box or a globe in three dimensions), and the metrics of the tick shown. Picking a cell of the slice, with the pointer or from the keyboard, reads it out under the picture and in the inspector, as picking one of a box or a globe does on a narrow page.
 * @param props - The stage's state, its actions and the cell canvas's ref.
 * @returns The stage. The model's name and run controls are drawn into the page's head slot, above the main area's tabs, so they stay in view whichever pane the main area shows.
 */
export function Stage(props: StageProps): ReactElement {
  const { actions, cells, state } = props;
  const { agentLayers, frame, hexagonal, layer, model, view } = state;
  const layout = useLayout();
  const marked = useFailureMarked();
  const stale = state.startFailed && frame !== undefined;
  const columns = frame?.width;
  const rows = frame?.height;
  const reached = frame?.tick ?? state.seeking?.tick ?? 0;
  const said = useRunSaid(state.seeking, frame?.tick);
  const controls = useRef<HTMLDivElement>(null);
  const focusLost = useRef(false);
  // The first control that can be pressed takes the focus the progress took with it: Play, once there is a world.
  useEffect(() => {
    if (state.seeking === undefined && focusLost.current) {
      focusLost.current = false;
      controls.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    }
  }, [state.seeking]);
  const shape = useMemo(() => {
    if (columns === undefined || rows === undefined) {
      return undefined;
    }
    const slice = { height: rows, width: columns };

    return hexagonal ? hexShape(slice) : squareShape(slice);
  }, [columns, hexagonal, rows]);

  return (
    <div className={stage}>
      <InSlot name={RUN_SLOT}>
        <header className={stageHeader}>
          <Title order={1} size="h4">
            {model.title}
          </Title>
          {state.beside}
          {/* Keyed by the model, so another model's summary is measured and cut afresh. */}
          <ModelSummary key={model.id} text={model.summary} />
        </header>
        <RunControls actions={actions} ref={controls} state={state} />
      </InSlot>
      {/* There before it has anything to say, as a region is only read out when what it holds changes. */}
      <VisuallyHidden data-testid="run-said" role="status">
        {said}
      </VisuallyHidden>
      {state.error === undefined ? undefined : (
        <Alert
          color="red"
          icon={<IconAlertTriangle aria-hidden size={ICON} />}
          role="alert"
          title={
            state.startFailed
              ? "The model did not start"
              : `The model stopped${state.stoppedAt === undefined ? "" : ` after tick ${String(state.stoppedAt)}`}`
          }
          variant="light"
        >
          <Text className={failureText} size="sm">
            {state.error}
          </Text>
          <Text c="dimmed" mt="xs" size="xs">
            {REBUILD}
          </Text>
          {marked ? (
            <Button
              color="red"
              leftSection={<IconCode aria-hidden size={SMALL_ICON} />}
              mt="xs"
              onClick={() => {
                askForFailure();
                layout.show("source");
              }}
              size="compact-sm"
              variant="light"
            >
              Show in source
            </Button>
          ) : undefined}
        </Alert>
      )}
      {state.fallback === undefined ? undefined : (
        <Alert data-testid="world-fallback" title="Shown as a slice" variant="light">
          {state.fallback}
        </Alert>
      )}
      <div className={stageBody} data-testid="stage-body">
        {state.seeking === undefined ? undefined : (
          <SeekProgress focusLost={focusLost} onStop={actions.stopSeek} seeking={state.seeking} />
        )}
        <div className={stageBodyLayout}>
          <div
            className={state.worldView === undefined ? canvasArea : worldArea}
            data-stale={stale || undefined}
            data-world-ready={frame !== undefined}
          >
            {state.worldView === undefined ? undefined : (
              <div className={worldFrame}>{state.worldView}</div>
            )}
            {/* A frame laid out for a box or a globe is not a picture: until the worker sends the slice the view asks for, the stage waits. */}
            {state.worldView !== undefined ? undefined : frame !== undefined &&
              layer !== undefined &&
              shape !== undefined &&
              frame.mode === "slice" ? (
              <CellPicker
                cells={cells}
                onPick={actions.pickCell}
                shape={shape}
                slice={{ height: frame.height, width: frame.width }}
              >
                {hexagonal ? (
                  <HexCanvas
                    columns={frame.width}
                    label={pictureLabel(layer, frame, { stale, view })}
                    layer={layer}
                    ref={cells}
                    shape={shape}
                    shown={view.cells}
                    ground={frame.ground}
                    values={frame.values}
                  />
                ) : (
                  <PixelCanvas
                    height={frame.height}
                    label={pictureLabel(layer, frame, { stale, view })}
                    layer={layer}
                    ref={cells}
                    shown={view.cells}
                    ground={frame.ground}
                    values={frame.values}
                    width={frame.width}
                  />
                )}
                {agentLayers.length === 0 && frame.strokes.total === 0 ? undefined : (
                  <AgentCanvas
                    cells={cells}
                    label={overlayLabel(agentLayers, frame.agents, frame.strokes)}
                    layers={frame.agents.map((entry) => entry.marks)}
                    shape={shape}
                    strokes={frame.strokes}
                  />
                )}
              </CellPicker>
            ) : state.error === undefined ? (
              <div className={waitingWorld} role="status">
                <LoadingLabel
                  label={state.seeking === undefined ? state.waiting : "Running the model"}
                />
                <Skeleton h="min(60cqh, 60cqw)" w="min(60cqh, 60cqw)" />
              </div>
            ) : undefined}
          </div>
          {state.worldControls}
          <div className={state.worldView === undefined ? stageSide : worldSide}>
            {state.readout === undefined ? undefined : (
              <div className={readoutBar}>
                <Text
                  aria-live="polite"
                  className={readoutLine}
                  component="output"
                  data-testid="inspector-readout"
                  ff="monospace"
                  size="xs"
                >
                  <IconCrosshair aria-hidden className={readoutMark} size={SMALL_ICON} />
                  <span>{readoutText(state.readout)}</span>
                </Text>
                <CloseButton
                  aria-label="Clear selection"
                  onClick={actions.clearReadout}
                  size="sm"
                />
              </div>
            )}
            <div className={metricsStrip}>
              {stale ? (
                <Text c="dimmed" size="xs">
                  The world and its readings are {EARLIER}.
                </Text>
              ) : undefined}
              <Text component="p" data-testid="metrics" role="status" size="sm">
                <span className={metricPill}>
                  <span className={metricKey}>Tick</span>{" "}
                  <span className={metricVal}>{reached}</span>
                </span>
                {Object.entries(frame?.metrics ?? {}).map(([name, value]) => (
                  <span className={metricPill} key={name}>
                    <span className={metricKey}>{name}</span>{" "}
                    <span className={metricVal}>{formatMetric(value)}</span>
                  </span>
                ))}
              </Text>
              {/* The row is laid out before the first frame, hidden, so the controls under the stage do not move down when the frame arrives. */}
              <Text
                c="dimmed"
                className={frame === undefined ? digestPending : digest}
                component="p"
                size="xs"
              >
                <span>Digest</span>
                <output aria-label="Digest">{frame?.digest ?? PENDING_DIGEST}</output>
                <Tooltip label="Copy digest">
                  <ActionIcon
                    aria-label="Copy digest"
                    className={touchTarget}
                    color="gray"
                    onClick={() => {
                      if (frame !== undefined) {
                        void copyText("digest", frame.digest);
                      }
                    }}
                    size="sm"
                  >
                    <IconCopy aria-hidden size={SMALL_ICON} />
                  </ActionIcon>
                </Tooltip>
              </Text>
            </div>
            <StagePlot frame={frame} />
          </div>
        </div>
      </div>
    </div>
  );
}
