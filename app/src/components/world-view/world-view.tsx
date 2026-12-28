import {
  ActionIcon,
  CloseButton,
  Tooltip,
  useComputedColorScheme,
  VisuallyHidden,
} from "@mantine/core";
import IconFocusCentered from "@tabler/icons-react/icons/IconFocusCentered";
import IconZoomIn from "@tabler/icons-react/icons/IconZoomIn";
import IconZoomOut from "@tabler/icons-react/icons/IconZoomOut";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactElement } from "react";
import {
  boxPlacement,
  buildOrbitalScene,
  buildTopopolisMesh,
  defaultCamera,
  dragOrbit,
  extent,
  hitSphere,
  KEY_TURN,
  nearestCell,
  orbit,
  pickOrbital,
  pickTopopolisCell,
  pickVoxel,
  quantiseCamera,
  rayThrough,
  viewProjection,
  volumeInstances,
  wheelSteps,
  zoom,
} from "@mearman/motes/web";
import type { AgentLayerSpec } from "@mearman/motes-wasm";
import type {
  AgentMarks,
  FrameResponse,
  GlobeMesh,
  LayerInfo,
  OrbitCamera,
  TopopolisInfo,
  Vector3,
  VolumeInstances,
  WorldView,
} from "@mearman/motes/web";
import { createSceneRenderer } from "./renderer.ts";
import type { GizmoLabel, RenderWork, SceneRenderer } from "./renderer.ts";
import { resolveSchemeColours } from "./scheme-colours.ts";
import type { SchemeColours } from "./scheme-colours.ts";
import {
  agentUnderPointer,
  axisName,
  pinchSteps,
  readoutText,
  worldSummary,
} from "./view-model.ts";
import type { Readout } from "./view-model.ts";
import { WorldKeys } from "../world-keys.tsx";
import * as classes from "./world-view.css.ts";

/** The properties of the three-dimensional view. */
export interface WorldViewProps {
  /** The frame to draw, in a box, globe, orbital, or topopolis mode. */
  readonly frame: FrameResponse;
  /** The view: its three-dimensional part sets the mode, the drawn axes, the clip plane and the camera the view opens with. */
  readonly world: WorldView;
  /** The layer the cells show. */
  readonly layer: LayerInfo;
  /** Whether the cells are drawn. */
  readonly cells: boolean;
  /** The model's agent layers, in the frame's `agents` index order. */
  readonly agentLayers: readonly AgentLayerSpec[];
  /** The globe's mesh, for the globe mode. */
  readonly globe: GlobeMesh | undefined;
  /** Multi-scale topopolis metadata when the model is hierarchical. */
  readonly topopolis?: TopopolisInfo | undefined;
  /** The readout to show over the drawing, the last inspection's or a picked agent/body's; undefined where the stage shows it under the world. */
  readonly readout: Readout | undefined;
  /**
   * Called with the camera once an interaction ends, so the link keeps it.
   * @param camera - The camera, on the link's grid.
   */
  readonly onCamera: (camera: OrbitCamera) => void;
  /**
   * Called when a cell is picked, with its entry in the frame's layout.
   * @param entry - The entry.
   */
  readonly onPickCell: (entry: number) => void;
  /**
   * Called when an agent mark or orbital body is picked, or with `undefined` when a pick found nothing.
   * @param readout - The readout.
   */
  readonly onPickAgent: (readout: Readout | undefined) => void;
  /** Clears the current picked readout, if provided. */
  readonly onClearReadout?: () => void;
  /** Reports WebGL frame render statistics cleanly to the inspector. */
  readonly onWork?: (work: RenderWork) => void;
  /**
   * Called when clicking along the torus knot in orbital view selects a topopolis segment.
   * @param segment - Selected global segment index.
   */
  readonly onSelectSegment?: ((segment: number) => void) | undefined;
  /**
   * Called when WebGL2 cannot draw the view after all, so the viewer falls back to the slice.
   * @param message - What failed.
   */
  readonly onFailure: (message: string) => void;
}

/** A press that moves less than this many pixels is a click, which picks; more is a drag, which turns. */
const CLICK_SLOP_PX = 4;
/** How far from a mark, in pixels, a click still picks it. */
const AGENT_PICK_PX = 8;
/** How long after the last wheel notch the camera is written to the link. */
const WHEEL_SETTLE_MS = 250;
const TWO_FINGERS = 2;
const CAMERA_ICON = 15;
const DEFAULT_TOPOPOLIS_SEGMENTS = 1_800_000;
/** The instances of a box whose cells are hidden: none. */
const NO_INSTANCES = volumeInstances(
  [],
  [0, 0, 0],
  { palette: "binary", range: [0, 1] },
  undefined,
);

/** How far an arrow key moves the crosshair with Shift held, in pixels. */
const AIM_STEP_PX = 16;
/** Which way each arrow key moves the crosshair, across and down. */
const AIM_KEYS: Readonly<Record<string, { readonly x: number; readonly y: number }>> = {
  ArrowDown: { x: 0, y: AIM_STEP_PX },
  ArrowLeft: { x: -AIM_STEP_PX, y: 0 },
  ArrowRight: { x: AIM_STEP_PX, y: 0 },
  ArrowUp: { x: 0, y: -AIM_STEP_PX },
};
/** The scale of the crosshair's place as it is said. */
const PERCENT = 100;

/** The camera keys: arrows turn, plus and minus zoom, Home resets. */
const KEY_ACTIONS: Readonly<
  Record<string, (camera: OrbitCamera, home: OrbitCamera) => OrbitCamera>
> = {
  "+": (camera) => zoom(camera, 1),
  "-": (camera) => zoom(camera, -1),
  "=": (camera) => zoom(camera, 1),
  ArrowDown: (camera) => orbit(camera, 0, -KEY_TURN),
  ArrowLeft: (camera) => orbit(camera, KEY_TURN, 0),
  ArrowRight: (camera) => orbit(camera, -KEY_TURN, 0),
  ArrowUp: (camera) => orbit(camera, 0, KEY_TURN),
  Home: (_camera, home) => home,
};

function boxSize(frame: FrameResponse): [number, number, number] {
  return [frame.width, frame.height, frame.depth];
}

/**
 * Draws a box of cells or a globe with WebGL2, turned by the pointer, the wheel, a pinch and the keyboard, with the agents over it. Nothing turns on its own, so a reduced-motion preference needs nothing turned off.
 * @param props - The frame, view and handlers.
 * @returns The view.
 */
export function WorldViewCanvas(props: WorldViewProps): ReactElement {
  const {
    agentLayers,
    cells,
    frame,
    globe,
    layer,
    onCamera,
    onClearReadout,
    onFailure,
    onPickAgent,
    onPickCell,
    onSelectSegment,
    onWork,
  } = props;
  const { readout, topopolis, world } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<SceneRenderer | undefined>(undefined);
  const [camera, setCamera] = useState<OrbitCamera>(world.camera);
  const [labels, setLabels] = useState<readonly GizmoLabel[]>([]);
  const [work, setWork] = useState<RenderWork | undefined>();
  /** The frames drawn so far, so a check can wait for the frame after a change before reading its work. */
  const [frames, setFrames] = useState(0);
  // Where the crosshair the keyboard picks with stands on the canvas, in pixels, or undefined while it is not shown.
  const [aim, setAim] = useState<{ readonly x: number; readonly y: number } | undefined>();
  // Whether the canvas has the focus from the keyboard: a press of the pointer gives it too, and needs no keys.
  const [keyed, setKeyed] = useState(false);
  const keysId = useId();
  const [colours, setColours] = useState<SchemeColours | undefined>();
  const [size, setSize] = useState({ height: 0, width: 0 });
  const scheme = useComputedColorScheme("light");
  const cameraNow = useRef(camera);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const press = useRef<{ x: number; y: number; moved: boolean } | undefined>(undefined);
  const pinch = useRef(0);
  const uploaded = useRef("");
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const home = useMemo(() => defaultCamera(world.mode), [world.mode]);

  // A new camera from the view (a reset, a mode switch, a link) replaces the one being turned.
  const [cameraSource, setCameraSource] = useState(world.camera);
  if (cameraSource !== world.camera) {
    setCameraSource(world.camera);
    setCamera(world.camera);
  }
  useEffect(() => {
    cameraNow.current = camera;
  }, [camera]);

  const commit = useCallback(() => {
    onCamera(quantiseCamera(cameraNow.current));
  }, [onCamera]);

  const turn = useCallback((next: OrbitCamera) => {
    cameraNow.current = next;
    setCamera(next);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return undefined;
    }
    try {
      renderer.current = createSceneRenderer(canvas);
      // A new renderer holds nothing yet, so the next frame uploads whatever it is.
      uploaded.current = "";
    } catch (error) {
      onFailure(error instanceof Error ? error.message : String(error));
    }

    return () => {
      renderer.current?.dispose();
      renderer.current = undefined;
    };
  }, [onFailure]);

  useEffect(() => {
    const stage = stageRef.current;
    if (stage !== null) {
      setColours(resolveSchemeColours(stage));
    }
  }, [scheme]);

  useEffect(() => {
    const stage = stageRef.current;
    if (stage === null) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      setSize({ height: stage.clientHeight, width: stage.clientWidth });
    });
    observer.observe(stage);

    return () => {
      observer.disconnect();
    };
  }, []);

  const isBox = world.mode === "volume3d" || world.mode === "volume4d";
  const isOrbital = world.mode === "orbital";
  const isTopopolis = world.mode === "topopolis";
  const instances: VolumeInstances = useMemo(
    () =>
      isBox && cells
        ? volumeInstances(frame.values, boxSize(frame), layer, world.clip)
        : NO_INSTANCES,
    [cells, frame, isBox, layer, world.clip],
  );
  const drawnEntries = useMemo(() => new Set(instances.entries), [instances]);
  const orbitalScene = useMemo(
    () =>
      isOrbital && frame.orbital !== undefined
        ? buildOrbitalScene(frame.orbital, scheme)
        : undefined,
    [frame.orbital, isOrbital, scheme],
  );
  const topopolisMesh = useMemo(
    () =>
      isTopopolis && frame.segmentFrame !== undefined
        ? buildTopopolisMesh(frame.segmentFrame, frame.view.cutaway ?? "cutaway", scheme)
        : undefined,
    [frame.segmentFrame, frame.view.cutaway, isTopopolis, scheme],
  );

  useEffect(() => {
    const current = renderer.current;
    // A frame of the same world drawn the same way (the worker answering a view that changed only the camera, or a repeated frame at start-up) uploads nothing.
    const key = JSON.stringify([
      frame.digest,
      frame.mode,
      frame.view.world?.axes,
      frame.view.fixed,
      frame.view.hiddenAgents,
      frame.view.layer,
      frame.view.segment,
      frame.view.cutaway,
      frame.segmentFrame?.segment,
      frame.orbital?.tick,
      cells,
      world.clip,
    ]);
    if (current === undefined || key === uploaded.current) {
      return;
    }
    uploaded.current = key;
    if (isBox) {
      current.setCells({ instances, kind: "box", size: boxSize(frame) });
    } else if (isOrbital && orbitalScene !== undefined) {
      current.setCells({ kind: "orbital", scene: orbitalScene });
    } else if (isTopopolis && topopolisMesh !== undefined && frame.segmentFrame !== undefined) {
      const shown = cells ? frame.values : new Float32Array(frame.values.length).fill(Number.NaN);
      current.setCells({ kind: "topopolis", layer, mesh: topopolisMesh, values: shown });
    } else if (globe !== undefined) {
      const shown = cells ? frame.values : new Float32Array(frame.values.length).fill(Number.NaN);
      current.setCells({ ground: frame.ground, kind: "globe", layer, mesh: globe, values: shown });
    }
    current.setAgents({ marks: frame.agents.map((entry) => entry.marks), strokes: frame.strokes });
  }, [
    cells,
    frame,
    globe,
    instances,
    isBox,
    isOrbital,
    isTopopolis,
    layer,
    orbitalScene,
    topopolisMesh,
    world.clip,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const current = renderer.current;
    if (canvas === null || current === undefined || colours === undefined || size.width === 0) {
      return undefined;
    }
    const ratio = window.devicePixelRatio;
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    const handle = requestAnimationFrame(() => {
      const drawn = current.draw(camera, colours);
      setLabels(drawn.labels);
      setWork(drawn.work);
      onWork?.(drawn.work);
      setFrames((count) => count + 1);
    });

    return () => {
      cancelAnimationFrame(handle);
    };
  }, [
    camera,
    colours,
    frame,
    size,
    cells,
    instances,
    isOrbital,
    isTopopolis,
    orbitalScene,
    topopolisMesh,
    onWork,
  ]);

  const aspect = size.width / Math.max(1, size.height);

  /** The scene position of a mark: box coordinates placed in the box, or a point of the sphere. */
  const placeMark = useCallback(
    (marks: AgentMarks, index: number): Vector3 => {
      const x = marks.x[index] ?? 0;
      const y = marks.y[index] ?? 0;
      const z = marks.z[index] ?? 0;
      if (!isBox) {
        return [x, y, z];
      }
      const { corner, unit } = boxPlacement(boxSize(frame));

      return [corner[0] + x * unit, corner[1] + y * unit, corner[2] + z * unit];
    },
    [frame, isBox],
  );

  function pick(clientX: number, clientY: number): void {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    const ndc = {
      x: ((clientX - bounds.left) / bounds.width) * 2 - 1,
      y: 1 - ((clientY - bounds.top) / bounds.height) * 2,
    };
    const matrix = viewProjection(camera, aspect);
    const hit = agentUnderPointer(
      frame.agents.map((entry) => ({
        marks: entry.marks,
        place: (index: number) => placeMark(entry.marks, index),
      })),
      matrix,
      { ...ndc, height: bounds.height, width: bounds.width },
      AGENT_PICK_PX,
    );
    if (hit !== undefined) {
      const drawnLayer = frame.agents[hit.layer];
      const spec = drawnLayer === undefined ? undefined : agentLayers[drawnLayer.index];
      const marks = drawnLayer?.marks;
      onPickAgent({
        index: hit.index,
        kind: "agent",
        layer: spec?.label ?? "Agent",
        position: [marks?.x[hit.index] ?? 0, marks?.y[hit.index] ?? 0, marks?.z[hit.index] ?? 0],
      });

      return;
    }
    const ray = rayThrough(camera, aspect, ndc);
    if (isOrbital && frame.orbital !== undefined) {
      const orbitalHit = pickOrbital(
        ray,
        frame.orbital,
        topopolis?.segments ?? DEFAULT_TOPOPOLIS_SEGMENTS,
      );
      if (orbitalHit?.kind === "segment") {
        onSelectSegment?.(orbitalHit.segment);
      } else if (orbitalHit?.kind === "body") {
        onPickAgent({
          alert: orbitalHit.body.alert,
          bodyKind: orbitalHit.body.kind,
          kind: "body",
          name: orbitalHit.body.name,
          population: orbitalHit.body.population,
          position: orbitalHit.position,
          tempK: orbitalHit.body.tempK,
        });
      } else {
        onPickAgent(undefined);
      }

      return;
    }
    if (isTopopolis && topopolisMesh !== undefined) {
      const entry = pickTopopolisCell(ray, topopolisMesh);
      if (entry === undefined) {
        onPickAgent(undefined);
      } else {
        onPickCell(entry);
      }

      return;
    }
    if (isBox) {
      const entry = pickVoxel(ray, boxSize(frame), (at) => drawnEntries.has(at));
      if (entry === undefined) {
        onPickAgent(undefined);
      } else {
        onPickCell(entry);
      }

      return;
    }
    const point = hitSphere(ray);
    if (point === undefined || globe === undefined) {
      onPickAgent(undefined);
    } else {
      onPickCell(nearestCell(globe.centres, point));
    }
  }

  /** Where the crosshair stands on the canvas: the middle until it is moved, and never past the canvas's edges. */
  const crosshair = {
    x: Math.min(size.width, Math.max(0, aim?.x ?? size.width / 2)),
    y: Math.min(size.height, Math.max(0, aim?.y ?? size.height / 2)),
  };

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>): void {
    setAim(undefined);
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    press.current = { moved: false, x: event.clientX, y: event.clientY };
    pinch.current = 0;
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>): void {
    const last = pointers.current.get(event.pointerId);
    if (last === undefined) {
      return;
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = press.current;
    if (
      start !== undefined &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX
    ) {
      start.moved = true;
    }
    if (pointers.current.size >= TWO_FINGERS) {
      const [first, second] = [...pointers.current.values()];
      if (first !== undefined && second !== undefined) {
        const spread = Math.hypot(first.x - second.x, first.y - second.y);
        if (pinch.current > 0) {
          turn(zoom(cameraNow.current, pinchSteps(pinch.current, spread)));
        }
        pinch.current = spread;
      }

      return;
    }
    turn(
      dragOrbit(
        cameraNow.current,
        { x: event.clientX - last.x, y: event.clientY - last.y },
        event.currentTarget.clientHeight,
      ),
    );
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>): void {
    pointers.current.delete(event.pointerId);
    const start = press.current;
    if (pointers.current.size === 0) {
      press.current = undefined;
      if (start !== undefined && !start.moved) {
        pick(event.clientX, event.clientY);
      } else {
        commit();
      }
    }
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return undefined;
    }
    // A wheel listener must not be passive to keep the page from scrolling, which React's onWheel cannot ask for.
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      turn(zoom(cameraNow.current, wheelSteps(event.deltaY)));
      clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(commit, WHEEL_SETTLE_MS);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      canvas.removeEventListener("wheel", onWheel);
      clearTimeout(wheelTimer.current);
    };
  }, [commit, turn]);

  function onKeyDown(event: KeyboardEvent<HTMLCanvasElement>): void {
    setKeyed(true);
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const aimed = event.shiftKey ? AIM_KEYS[event.key] : undefined;
    if (aimed !== undefined || event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      setAim({ x: crosshair.x + (aimed?.x ?? 0), y: crosshair.y + (aimed?.y ?? 0) });
      if (aimed === undefined) {
        const bounds = event.currentTarget.getBoundingClientRect();
        pick(bounds.left + crosshair.x, bounds.top + crosshair.y);
      }

      return;
    }
    const action = KEY_ACTIONS[event.key];
    if (action === undefined) {
      return;
    }
    // The viewer's own keys (the arrows step the system) must not also act on a key the camera took.
    event.preventDefault();
    event.stopPropagation();
    turn(action(cameraNow.current, home));
  }

  const [low, high] = extent(frame.values);
  const drawnCount = isBox
    ? instances.count
    : isOrbital
      ? (frame.orbital?.bodies.length ?? 0)
      : isTopopolis
        ? frame.values.length
        : frame.width;
  const segment = frame.segmentFrame?.segment ?? frame.view.segment;
  const summary = worldSummary({
    agents: frame.agents.flatMap((entry) => {
      const spec = agentLayers[entry.index];

      return spec === undefined ? [] : [{ shown: entry.marks.x.length, spec }];
    }),
    axes: world.axes,
    camera,
    drawn: drawnCount,
    layer: layer.bare === true ? undefined : { high, label: layer.label, low },
    mode: world.mode,
    ...(segment === undefined ? {} : { segment }),
    size: isBox ? boxSize(frame) : [drawnCount],
  });
  const subject =
    world.mode === "globe"
      ? `Globe of ${layer.label}`
      : world.mode === "orbital"
        ? "Orbital view of Eta Leporis"
        : world.mode === "topopolis"
          ? `Topopolis view of ${layer.label}`
          : `Box of ${layer.label}`;

  return (
    <div aria-label={subject} className={classes.stage} ref={stageRef} role="region">
      <canvas
        aria-describedby={keysId}
        aria-label={`${subject}, a picker of cells`}
        className={classes.canvas}
        data-agents={work?.agents}
        data-bytes-uploaded={work?.bytesUploaded}
        data-cells={work?.cells}
        data-draw-calls={work?.drawCalls}
        data-frames={frames}
        data-stroke-count={frame.strokes.x0.length}
        data-testid="world-canvas"
        onBlur={() => {
          setAim(undefined);
          setKeyed(false);
        }}
        onFocus={(event) => {
          setKeyed(event.currentTarget.matches(":focus-visible"));
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (KEY_ACTIONS[event.key] !== undefined) {
            commit();
          }
        }}
        onPointerCancel={onPointerUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={canvasRef}
        tabIndex={0}
      />
      {aim === undefined ? undefined : (
        <>
          <span
            aria-hidden
            className={classes.crosshair}
            data-testid="world-crosshair"
            style={{ left: crosshair.x, top: crosshair.y }}
          />
          <VisuallyHidden role="status">
            {`Crosshair ${String(Math.round((crosshair.x / size.width) * PERCENT))}% across, ${String(Math.round((crosshair.y / size.height) * PERCENT))}% down`}
          </VisuallyHidden>
        </>
      )}
      <WorldKeys
        at={aim === undefined ? undefined : crosshair.y / size.height}
        besideTools
        focused={keyed}
        id={keysId}
        text={`Shift and the arrow keys move a crosshair, and Enter ${isOrbital ? "reads out the body it is on, or opens the segment of the ring" : "reads out what it is on"}. The arrow keys alone turn the world, plus and minus zoom, and Home resets the view.`}
      />
      {labels.map((label) => (
        <span
          className={classes.gizmoLabel}
          key={label.text}
          style={{ left: label.x, top: label.y }}
        >
          {axisName(world.axes[Number(label.text)] ?? 0)}
        </span>
      ))}
      {readout === undefined ? undefined : (
        <div className={classes.readout}>
          <output aria-live="polite" data-testid="inspector-readout">
            {readoutText(readout)}
          </output>
          {onClearReadout === undefined ? undefined : (
            <CloseButton aria-label="Clear selection" onClick={onClearReadout} size="sm" />
          )}
        </div>
      )}
      <div
        aria-label="Camera controls"
        className={classes.cameraTools}
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
        role="toolbar"
      >
        <Tooltip label="Zoom in (+)">
          <ActionIcon
            aria-label="Zoom in"
            color="gray"
            onClick={() => {
              turn(zoom(cameraNow.current, 1));
              commit();
            }}
            size="sm"
            variant="subtle"
          >
            <IconZoomIn aria-hidden size={CAMERA_ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Zoom out (-)">
          <ActionIcon
            aria-label="Zoom out"
            color="gray"
            onClick={() => {
              turn(zoom(cameraNow.current, -1));
              commit();
            }}
            size="sm"
            variant="subtle"
          >
            <IconZoomOut aria-hidden size={CAMERA_ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Reset camera (Home)">
          <ActionIcon
            aria-label="Reset camera"
            color="gray"
            onClick={() => {
              turn(home);
              commit();
            }}
            size="sm"
            variant="subtle"
          >
            <IconFocusCentered aria-hidden size={CAMERA_ICON} />
          </ActionIcon>
        </Tooltip>
      </div>
      <VisuallyHidden aria-live="polite" data-testid="world-summary">
        {summary}
      </VisuallyHidden>
    </div>
  );
}
