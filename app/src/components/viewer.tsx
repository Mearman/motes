import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { deflateCodec, encodeState } from "@mearman/motes/web";
import type { ViewerState, ViewOptions } from "@mearman/motes/web";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { useDebounced } from "../hooks/use-debounced.ts";
import { useRunner } from "../hooks/use-runner.ts";
import { runHash } from "../route.ts";
import { overlayLabel } from "../agent-summary.ts";
import { normaliseView } from "../viewer-state.ts";
import { AgentCanvas } from "./agent-canvas.tsx";
import { LayerPanel } from "./layer-panel.tsx";
import { MetricsPlot } from "./metrics-plot.tsx";
import { ParameterPanel } from "./parameter-panel.tsx";
import { PixelCanvas } from "./pixel-canvas.tsx";
import { SliceControls } from "./slice-controls.tsx";
import { pictureFrame } from "./stage.css.ts";
import { Alert } from "@mantine/core";
import { supportsWebGL2 } from "./world-view/renderer.ts";
import { cellReadout, fitWorldView, readoutText } from "./world-view/view-model.ts";
import type { Readout } from "./world-view/view-model.ts";
import { WorldControls } from "./world-view/world-controls.tsx";
import { WorldViewCanvas } from "./world-view/world-view.tsx";

/** The properties of the viewer. */
interface ViewerProps {
  /** The model. */
  readonly model: ModelDefinition;
  /** The state to open it at: parameters, seed, tick and view. */
  readonly initial: ViewerState;
  /**
   * Called with what the user picked (a cell and its values, or an agent), for an inspector panel; the viewer also shows it itself.
   * @param readout - The readout, or `undefined` when a pick found nothing.
   */
  readonly onInspect?: (readout: Readout | undefined) => void;
}

/** What the viewer says when it cannot draw in three dimensions. */
const NO_WEBGL =
  "This browser cannot draw in 3D (WebGL2 is unavailable), so the model is shown as a slice.";

/** Ticks per second the speed slider offers. */
const SPEED_MIN = 1;
const SPEED_MAX = 240;
const SPEED_DEFAULT = 20;
/** How long a change must be still before the system is rebuilt or the address is rewritten. */
const REBUILD_DELAY_MS = 150;
const ADDRESS_DELAY_MS = 300;
const COPIED_NOTICE_MS = 2500;
const SEED_MAX = 4_294_967_295;
const SEED_RANGE = SEED_MAX + 1;
const PRECISION = 4;

function formatMetric(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString("en-GB") : value.toPrecision(PRECISION);
}

/** The elements that use the arrow keys themselves. */
const ARROW_OWNERS: readonly string[] = ["INPUT", "SELECT", "TEXTAREA"];
/** The roles whose elements use the arrow keys themselves, such as a slider's thumb. */
const ARROW_ROLES: readonly string[] = ["slider", "radio", "listbox", "option"];

/** Whether the focused element uses this key itself: a field uses the arrows and the space bar, a button the space bar. */
function ownsKey(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (
    target.isContentEditable ||
    ARROW_OWNERS.includes(target.tagName) ||
    ARROW_ROLES.includes(target.getAttribute("role") ?? "")
  ) {
    return true;
  }

  return key === " " && target.tagName === "BUTTON";
}

/**
 * Runs a model and shows it: the picture, the controls, the metrics and the plot. The address bar always holds the whole state, rewritten in place and never pushed, so copying it from the bar or with the button gives a link that reopens the system at the same tick.
 * @param props - The model and the state to open at.
 * @returns The viewer.
 */
export function Viewer(props: ViewerProps): ReactElement {
  const { initial, model, onInspect } = props;
  const { send, snapshot } = useRunner();
  const [drawable, setDrawable] = useState(supportsWebGL2);
  const [fallback, setFallback] = useState(drawable ? undefined : NO_WEBGL);
  const [agentReadout, setAgentReadout] = useState<Readout | undefined>();
  const [build, setBuild] = useState({ seed: initial.seed, values: initial.values });
  const [rawView, setRawView] = useState<ViewOptions>(initial.view);
  const [speed, setSpeed] = useState(SPEED_DEFAULT);
  const [notice, setNotice] = useState("");
  const wasPlaying = useRef(false);
  const speedNow = useRef(SPEED_DEFAULT);
  const viewNow = useRef(initial.view);
  const seedId = useId();
  const speedId = useId();
  const tickId = useId();
  const layerId = useId();
  const cells = useRef<HTMLCanvasElement>(null);
  const { error, frame, inspection, ready } = snapshot;
  const { seed, values } = build;
  const [firstBuild] = useState(build);

  // A link may be edited by hand or made for another shape of lattice, so the view is fitted to the system once its axes are known; its three-dimensional part is drawn only where the space offers it and the browser can, and the link keeps the one asked for either way.
  const view = useMemo(
    () =>
      ready === undefined
        ? rawView
        : {
            ...normaliseView(
              rawView,
              ready.axisSizes,
              ready.layers.length,
              ready.agentLayers.length,
            ),
            world: fitWorldView(rawView.world, ready, drawable),
          },
    [drawable, rawView, ready],
  );
  const linkView = useMemo(
    () =>
      ready === undefined ? rawView : { ...view, world: fitWorldView(rawView.world, ready, true) },
    [rawView, ready, view],
  );
  const readout = agentReadout ?? (inspection === undefined ? undefined : cellReadout(inspection));
  useEffect(() => {
    onInspect?.(readout);
  }, [onInspect, readout]);
  const pickCell = useCallback(
    (entry: number) => {
      setAgentReadout(undefined);
      send({ entry, type: "inspect" });
    },
    [send],
  );
  const failWorld = useCallback((message: string) => {
    setDrawable(false);
    setFallback(`${NO_WEBGL} ${message}`);
  }, []);
  const updateView = useCallback((next: ViewOptions) => {
    viewNow.current = next;
    setRawView(next);
  }, []);
  // The camera is the page's alone: the worker is sent a view only when what it draws changes, so turning the camera never recomputes or re-uploads a frame.
  const drawnKey = JSON.stringify({ ...view, world: view.world && { ...view.world, camera: 0 } });
  useEffect(() => {
    viewNow.current = view;
  }, [view]);
  useEffect(() => {
    send({ type: "view", view: viewNow.current });
  }, [drawnKey, send]);

  // The system is rebuilt from its parameters and seed once they have stopped changing; the first build opens at the tick of the link, later ones at tick 0.
  const settledBuild = useDebounced(build, REBUILD_DELAY_MS);
  useEffect(() => {
    send({
      model: model.id,
      seed: settledBuild.seed,
      tick: settledBuild === firstBuild ? initial.tick : 0,
      type: "init",
      values: settledBuild.values,
      view: viewNow.current,
    });
  }, [firstBuild, initial.tick, model.id, send, settledBuild]);
  useEffect(() => {
    if (ready !== undefined && wasPlaying.current) {
      send({ ticksPerSecond: speedNow.current, type: "play" });
    }
  }, [ready, send]);

  const playing = frame?.playing === true;
  useEffect(() => {
    wasPlaying.current = playing;
  }, [playing]);

  const tick = frame?.tick;
  const engine = initial.engine;
  const modelId = model.id;
  const snapshotOfState = useMemo(
    () =>
      tick === undefined
        ? undefined
        : {
            engine,
            model: { id: modelId, kind: "id" as const },
            seed,
            tick,
            values,
            view: linkView,
          },
    [engine, linkView, modelId, seed, tick, values],
  );
  const writeAddress = useCallback(async (state: ViewerState): Promise<void> => {
    window.history.replaceState(null, "", runHash(await encodeState(state, deflateCodec)));
  }, []);
  const addressState = useDebounced(snapshotOfState, ADDRESS_DELAY_MS);
  useEffect(() => {
    if (addressState !== undefined) {
      void writeAddress(addressState);
    }
  }, [addressState, writeAddress]);

  const togglePlay = useCallback(() => {
    send(playing ? { type: "pause" } : { ticksPerSecond: speed, type: "play" });
  }, [playing, send, speed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (ownsKey(event.target, event.key) || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key === " ") {
        event.preventDefault();
        togglePlay();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        send({ type: "step" });
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        send({ type: "back" });
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [send, togglePlay]);

  async function copyLink(): Promise<void> {
    if (snapshotOfState !== undefined) {
      await writeAddress(snapshotOfState);
    }
    await navigator.clipboard.writeText(window.location.href);
    setNotice("Link copied");
    setTimeout(() => {
      setNotice("");
    }, COPIED_NOTICE_MS);
  }

  const sizes = ready?.axisSizes;
  const layers = ready?.layers ?? [];
  const agentLayers = ready?.agentLayers ?? [];
  const layer = layers[view.layer];
  const furthest = frame?.ticks.at(-1) ?? 0;

  return (
    <div className="viewer">
      <h1>{model.title}</h1>
      <p className="summary">{model.summary}</p>
      {error === undefined ? undefined : (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      {fallback === undefined || ready === undefined || ready.modes.length <= 1 ? undefined : (
        <Alert data-testid="world-fallback" title="Shown as a slice" variant="light">
          {fallback}
        </Alert>
      )}
      <div className="stage">
        <div className="picture">
          {frame !== undefined &&
          layer !== undefined &&
          view.world !== undefined &&
          frame.mode !== "slice" ? (
            <WorldViewCanvas
              agentLayers={agentLayers}
              cells={view.cells}
              frame={frame}
              globe={ready?.globe}
              layer={layer}
              onCamera={(camera) => {
                const world = view.world;
                if (world !== undefined) {
                  updateView({ ...view, world: { ...world, camera } });
                }
              }}
              onFailure={failWorld}
              onPickAgent={setAgentReadout}
              onPickCell={pickCell}
              readout={readout}
              world={view.world}
            />
          ) : frame !== undefined && layer !== undefined && frame.mode === "slice" ? (
            <div
              className={pictureFrame}
              onPointerUp={(event) => {
                const bounds = event.currentTarget.getBoundingClientRect();
                const x = Math.floor(((event.clientX - bounds.left) / bounds.width) * frame.width);
                const y = Math.floor(((event.clientY - bounds.top) / bounds.height) * frame.height);
                if (x >= 0 && y >= 0 && x < frame.width && y < frame.height) {
                  pickCell(y * frame.width + x);
                }
              }}
            >
              <PixelCanvas
                height={frame.height}
                label={
                  view.cells
                    ? `${layer.label} at tick ${String(frame.tick)}`
                    : `Patches hidden at tick ${String(frame.tick)}`
                }
                layer={layer}
                ref={cells}
                shown={view.cells}
                values={frame.values}
                width={frame.width}
              />
              {agentLayers.length === 0 ? undefined : (
                <AgentCanvas
                  cells={cells}
                  height={frame.height}
                  label={overlayLabel(agentLayers, frame.agents)}
                  layers={frame.agents.map((entry) => entry.marks)}
                  width={frame.width}
                />
              )}
            </div>
          ) : (
            <p role="status">Building the model.</p>
          )}
          {view.world === undefined && readout !== undefined ? (
            <output aria-live="polite" data-testid="inspector-readout">
              {readoutText(readout)}
            </output>
          ) : undefined}
          <p className="metrics" data-testid="metrics" role="status">
            <span>Tick {frame?.tick ?? 0}</span>
            {Object.entries(frame?.metrics ?? {}).map(([name, value]) => (
              <span key={name}>
                {name} {formatMetric(value)}
              </span>
            ))}
          </p>
          {frame === undefined ? undefined : (
            <MetricsPlot series={frame.series} ticks={frame.ticks} />
          )}
          {frame === undefined ? undefined : (
            <p className="digest">
              Snapshot digest <output aria-label="Snapshot digest">{frame.digest}</output>
            </p>
          )}
        </div>
        <div className="controls">
          <div className="buttons">
            <button onClick={togglePlay} type="button">
              {playing ? "Pause" : "Play"}
            </button>
            <button
              onClick={() => {
                send({ type: "step" });
              }}
              type="button"
            >
              Step
            </button>
            <button
              onClick={() => {
                void copyLink();
              }}
              type="button"
            >
              Copy link
            </button>
            <span aria-live="polite" className="notice">
              {notice}
            </span>
          </div>
          <p className="hint">Space plays or pauses. The arrow keys step.</p>
          <div className="field">
            <label htmlFor={tickId}>
              Tick
              <output className="readout">{frame?.tick ?? 0}</output>
            </label>
            <input
              id={tickId}
              max={Math.max(furthest, frame?.tick ?? 0, 1)}
              min={0}
              onChange={(event) => {
                send({ tick: Number(event.target.value), type: "seek" });
              }}
              type="range"
              value={frame?.tick ?? 0}
            />
          </div>
          <div className="field">
            <label htmlFor={speedId}>
              Speed
              <output className="readout">{speed} ticks per second</output>
            </label>
            <input
              id={speedId}
              max={SPEED_MAX}
              min={SPEED_MIN}
              onChange={(event) => {
                const next = Number(event.target.value);
                setSpeed(next);
                speedNow.current = next;
                if (playing) {
                  send({ ticksPerSecond: next, type: "play" });
                }
              }}
              type="range"
              value={speed}
            />
          </div>
          <div className="field seed">
            <label htmlFor={seedId}>Seed</label>
            <input
              id={seedId}
              max={SEED_MAX}
              min={0}
              onChange={(event) => {
                setBuild({
                  ...build,
                  seed: Math.min(SEED_MAX, Math.max(0, Math.trunc(Number(event.target.value)))),
                });
              }}
              type="number"
              value={seed}
            />
            <button
              onClick={() => {
                setBuild({ ...build, seed: Math.floor(Math.random() * SEED_RANGE) });
              }}
              type="button"
            >
              Reroll
            </button>
          </div>
          {layers.length > 1 ? (
            <div className="field">
              <label htmlFor={layerId}>Layer</label>
              <select
                id={layerId}
                onChange={(event) => {
                  updateView({ ...view, layer: Number(event.target.value) });
                }}
                value={view.layer}
              >
                {layers.map((entry, index) => (
                  <option key={entry.label} value={index}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </div>
          ) : undefined}
          {layer === undefined ? undefined : (
            <LayerPanel
              agentLayers={agentLayers}
              cells={layer}
              drawn={frame?.agents ?? []}
              onChange={updateView}
              view={view}
            />
          )}
          {ready === undefined ? undefined : (
            <WorldControls
              drawable={drawable}
              modes={ready.modes}
              onChange={updateView}
              sizes={ready.axisSizes}
              view={view}
            />
          )}
          {sizes === undefined || view.world !== undefined ? undefined : (
            <SliceControls onChange={updateView} sizes={sizes} view={view} />
          )}
          <ParameterPanel
            model={model}
            onChange={(next) => {
              setBuild({ ...build, values: next });
            }}
            values={values}
          />
        </div>
      </div>
    </div>
  );
}
