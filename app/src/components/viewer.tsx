import { Badge, Button } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import IconDeviceFloppy from "@tabler/icons-react/icons/IconDeviceFloppy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { defaultCamera, deflateCodec, encodeState, normaliseView } from "@mearman/motes/web";
import type { ModelReference, ReadyResponse, ViewerState, ViewOptions } from "@mearman/motes/web";
import { LinkPayloadError } from "@mearman/motes/document";
import { replaceAddress } from "../hooks/replace-address.ts";
import { useDebounced } from "../hooks/use-debounced.ts";
import { useNewExperiment } from "../hooks/use-new-experiment.ts";
import { useRunner } from "../hooks/use-runner.ts";
import { templates } from "../templates.ts";
import { myModelHash, runHash } from "../route.ts";
import { useLinkPanes } from "../document-editor/pane-choice.ts";
import { shownModel, valuesFor } from "../runtime/printed.ts";
import type { PrintedModel, ViewedModel } from "../runtime/printed.ts";
import { copyLink, provideLink } from "../workbench/commands.tsx";
import type { LinkReadiness } from "../workbench/commands.tsx";
import { announce, log } from "../workbench/output-log.ts";
import { didNotStart, isStuck } from "../workbench/status-store.ts";
import { NARROW_QUERY } from "../workbench/layout.tsx";
import { InSlot } from "../workbench/slots.tsx";
import {
  InspectorPanel,
  LayersPanel,
  ParametersPanel,
  PlotsPanel,
  RunTable,
} from "./model-panels.tsx";
import { SEED_MAX } from "../number-entry.ts";
import { SPEED, Stage } from "./stage.tsx";
import { BUILDING } from "./states.tsx";
import { headerAction } from "./stage.css.ts";
import { supportsWebGL2 } from "./world-view/renderer.ts";
import type { RenderWork } from "./world-view/renderer.ts";
import { COMPACT_QUERY, WorldControls } from "./world-view/world-controls.tsx";
import {
  cellReadout,
  drawnSpace,
  fitWorldView,
  linkedView,
  namedView,
  openingView,
  sharesView,
  withLayer,
} from "./world-view/view-model.ts";
import type { Readout } from "./world-view/view-model.ts";
import { WorldViewCanvas } from "./world-view/world-view.tsx";

/** The properties of the viewer. */
interface ViewerProps {
  /** The model. */
  readonly model: ViewedModel;
  /** The state to open it at: parameters, seed, tick and view. */
  readonly initial: ViewerState;
  /** The program run in place of the registry's model: the one a document prints, or a model written as code; or undefined to run the registry's. */
  readonly printed?: PrintedModel | undefined;
  /** The model as the address and the links carry it: a library model by its id while its document means what its template does, else the edited document, the document of the user's own or the code. The same object while it carries the same model. */
  readonly link: ModelReference;
  /** The model's id in My models, where the page saves it: the address then names it there with the state, and the link that is copied carries the whole model, since the address opens only in this browser. Undefined for a model that is not saved. */
  readonly saved?: string | undefined;
  /** Whether the state names no view, so the stage shows the view the model's space opens with once it is built. */
  readonly unviewed?: boolean;
  /** The button beside the model's name that keeps it in My models, or undefined for none. */
  readonly keep?: Keep | undefined;
}

/** A button that keeps the model in My models. */
export interface Keep {
  readonly label: string;
  /** Keeps the model at the state shown now. */
  readonly onKeep: (state: ViewerState) => void;
}

/** The size of the keeping button's icon, in pixels. */
const KEEP_ICON = 14;

/** What the viewer says when it cannot draw in three dimensions. */
const NO_WEBGL =
  "This browser cannot draw in 3D (WebGL2 is unavailable), so the model is shown as a slice.";

/** How long a change must be still before the system is rebuilt or the address is rewritten. */
const REBUILD_DELAY_MS = 150;
const ADDRESS_DELAY_MS = 300;
const SEED_RANGE = SEED_MAX + 1;

/** The elements that use the arrow keys themselves. */
const ARROW_OWNERS: readonly string[] = ["INPUT", "SELECT", "TEXTAREA"];
/** The roles whose elements use the arrow keys themselves, such as a slider's thumb or a separator that resizes a pane. */
const ARROW_ROLES: readonly string[] = ["slider", "separator", "radio", "listbox", "option"];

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
 * Writes a state into the address, in place.
 * @param state - The state.
 * @param saved - The model's id in My models, which the address then names in place of the model; undefined for a model that is not saved.
 * @returns Whether the address holds it: an edited document too large for a link leaves the address as it was and gives the reason.
 */
async function writeStateAddress(
  state: ViewerState,
  saved: string | undefined,
): Promise<LinkReadiness> {
  if (saved !== undefined) {
    const kept: ViewerState = { ...state, model: { id: saved, kind: "id" } };
    await replaceAddress(async () =>
      myModelHash(saved, await encodeState(kept, deflateCodec, templates)),
    );

    return { ok: true };
  }
  try {
    await replaceAddress(async () => runHash(await encodeState(state, deflateCodec, templates)));
  } catch (error) {
    if (error instanceof LinkPayloadError) {
      return {
        ok: false,
        reason: `The edited model is too large to share as a link. ${error.message} The address still holds the last state a link could.`,
      };
    }
    throw error;
  }

  return { ok: true };
}

/**
 * The link that carries a saved model whole, which opens in any browser, unlike the page's own address.
 * @param state - The state, with the model itself.
 * @returns The link, or why no link can hold the model.
 */
async function wholeLink(state: ViewerState): Promise<LinkReadiness> {
  try {
    const { href } = new URL(
      runHash(await encodeState(state, deflateCodec, templates)),
      window.location.href,
    );

    return { link: href, ok: true };
  } catch (error) {
    if (error instanceof LinkPayloadError) {
      return {
        ok: false,
        reason: `The model is too large to share as a link. ${error.message} It is kept in My models.`,
      };
    }
    throw error;
  }
}

/**
 * Runs a model and shows it across the workbench: the stage in place, and the parameters, layers, inspector, plots and run table in the workbench's slots, each drawn from this one state so every pane acts on the same running model. The address bar always holds the whole state, rewritten in place and never pushed, so copying it from the bar or with the button gives a link that reopens the system at the same tick.
 * @param props - The model and the state to open at.
 * @returns The viewer.
 */
export function Viewer(props: ViewerProps): ReactElement {
  const { initial, keep, link, model, printed, saved, unviewed = false } = props;
  const { clearInspection, send, snapshot, trace } = useRunner(printed?.language ?? "typescript");
  const [build, setBuild] = useState({ seed: initial.seed, values: initial.values });
  const [rawView, setRawView] = useState<ViewOptions>(initial.view);
  const [speed, setSpeed] = useState<number>(SPEED.default);
  const [drawable, setDrawable] = useState(supportsWebGL2);
  const [fallback, setFallback] = useState(drawable ? undefined : NO_WEBGL);
  const [agentReadout, setAgentReadout] = useState<Readout | undefined>();
  const [renderWork, setRenderWork] = useState<RenderWork | undefined>();
  const wasPlaying = useRef(false);
  const speedNow = useRef<number>(SPEED.default);
  const viewNow = useRef(initial.view);
  const cells = useRef<HTMLCanvasElement>(null);
  const { error, failure, frame, inspection, ready, seeking } = snapshot;
  // What the last system built offers. A rebuild that puts the layer shown on another kind of space, or on another number of lattice axes (a model's dimensions changed in its parameters, or restored by Reset defaults), shows the new space as a link to it opens, not the old space's axes and coordinates clamped into it; the first build keeps the view of the link, unless it named none.
  const [built, setBuilt] = useState<ReadyResponse | undefined>();
  if (ready !== undefined && ready !== built) {
    setBuilt(ready);
    const space = drawnSpace(ready, rawView.layer);
    if (built === undefined ? unviewed : !sharesView(drawnSpace(built, rawView.layer), space)) {
      setRawView(openingView(rawView, space));
    } else if (built === undefined) {
      setRawView(linkedView(rawView, space));
    }
  }
  const { seed } = build;
  // The parameters the panel lists and the values it shows follow the document once it is edited, not the registered model.
  const shown = useMemo(() => shownModel(model, printed), [model, printed]);
  const values = useMemo(
    () => (printed === undefined ? build.values : valuesFor(shown, build.values)),
    [build.values, printed, shown],
  );
  const experiment = useNewExperiment(link, Object.keys(shown.parameters).length > 0);
  // A link that names a library model alone holds only the parameters that model has; a link that carries a document or code holds their own.
  const linkValues = useMemo(
    () =>
      printed === undefined || link.kind !== "id"
        ? values
        : Object.fromEntries(Object.entries(values).filter(([name]) => name in model.parameters)),
    [link, model.parameters, printed, values],
  );
  const [firstBuild] = useState(build);
  const [firstPrinted] = useState(printed);

  // A link may be edited by hand or made for another shape of lattice, so the view is fitted to the system once its axes are known; its three-dimensional part is drawn only where the space offers it and the browser can, and the link keeps the one asked for either way.
  const view = useMemo(() => {
    if (ready === undefined) {
      return rawView;
    }
    const space = drawnSpace(ready, rawView.layer);

    return {
      ...normaliseView(rawView, {
        agentLayers: ready.agentLayers.length,
        axisSizes: space.axisSizes,
        layers: ready.layers.length,
        segments: space.topopolis?.segments,
      }),
      world: fitWorldView(rawView.world, space, drawable),
    };
  }, [drawable, rawView, ready]);
  const linkView = useMemo(() => {
    if (ready === undefined) {
      return rawView;
    }
    const space = drawnSpace(ready, rawView.layer);

    return namedView({ ...view, world: fitWorldView(rawView.world, space, true) }, space);
  }, [rawView, ready, view]);
  const shownSpace = ready === undefined ? undefined : drawnSpace(ready, view.layer);
  // An inspection answered after a layer of another tier was chosen is of a cell of the space left.
  const inspected =
    inspection !== undefined && ready?.spaces[inspection.space] === shownSpace
      ? inspection
      : undefined;
  const readout = agentReadout ?? (inspected === undefined ? undefined : cellReadout(inspected));
  const clearReadout = useCallback(() => {
    setAgentReadout(undefined);
    clearInspection();
  }, [clearInspection]);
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
  // The bodies of a star system are layers of its own tier, so opening a segment of the ring they lie around shows a layer of the ring.
  const ringLayer = shownSpace?.space.kind === "orbitalSystem" ? shownSpace.ringLayer : view.layer;
  const selectSegment = useCallback(
    (segment: number) => {
      const current = viewNow.current;
      if (ringLayer === undefined) {
        return;
      }
      updateView({
        ...current,
        layer: ringLayer,
        cutaway: current.cutaway ?? "cutaway",
        fixed: current.fixed.map((value, index) => (index === 0 ? segment : value)),
        segment,
        world: {
          axes: [0, 1, 2],
          camera: defaultCamera("topopolis"),
          clip: undefined,
          mode: "topopolis",
        },
      });
      // The world changes from the star system to the ring's surface, with nothing read out: this says what was chosen.
      announce("info", `Segment ${segment.toLocaleString("en-GB")} of the ring is open.`);
    },
    [ringLayer, updateView],
  );
  const changeLayers = useCallback(
    (next: ViewOptions) => {
      if (ready === undefined || next.layer === viewNow.current.layer) {
        updateView(next);

        return;
      }
      setAgentReadout(undefined);
      updateView(withLayer(viewNow.current, next.layer, ready));
    },
    [ready, updateView],
  );
  const ring =
    ready === undefined || ringLayer === undefined
      ? undefined
      : drawnSpace(ready, ringLayer).topopolis;
  const focusParameter = shownSpace?.topopolis?.focusParameter;
  const simulateSegment = useCallback(
    (segment: number) => {
      if (focusParameter !== undefined) {
        setBuild((previous) => ({
          ...previous,
          values: { ...previous.values, [focusParameter]: segment },
        }));
      }
    },
    [focusParameter],
  );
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
    // A printed program takes the values of the parameters it declares; one it adds starts at its default.
    const fitted =
      printed === undefined ? settledBuild.values : valuesFor(shown, settledBuild.values);
    send({
      model: model.id,
      seed: settledBuild.seed,
      ...(printed === undefined ? {} : { source: printed.source }),
      // The first build opens at the link's tick, a link's edited document included; a rebuild, or a program changed since, starts at tick 0.
      tick: settledBuild === firstBuild && printed === firstPrinted ? initial.tick : 0,
      type: "init",
      values: fitted,
      view: viewNow.current,
    });
  }, [firstBuild, firstPrinted, initial.tick, model.id, printed, send, settledBuild, shown]);
  useEffect(() => {
    if (ready !== undefined && wasPlaying.current) {
      send({ ticksPerSecond: speedNow.current, type: "play" });
    }
  }, [ready, send]);

  // A run an error stopped sends no frame that says so.
  const playing = frame?.playing === true && error === undefined;
  const stuck = isStuck({ error, failure, tick: frame?.tick });
  // A run stopped by an error goes on once an edit mends the model, as an edit of a playing model does.
  const wasDrawnPlaying = frame?.playing === true;
  useEffect(() => {
    wasPlaying.current = wasDrawnPlaying;
  }, [wasDrawnPlaying]);

  const tick = frame?.tick;
  const panes = useLinkPanes();
  const engine = initial.engine;
  // A model whose program does not build draws no frame to read the tick from, and is still a model to keep: it is kept at the tick it was opened at.
  const keptTick = tick ?? (error === undefined ? undefined : initial.tick);
  const keepable = useMemo((): ViewerState | undefined => {
    return keptTick === undefined
      ? undefined
      : {
          engine,
          model: link,
          seed,
          tick: keptTick,
          values: linkValues,
          // The editor's views ride in the link when they are not what the first visit shows at the editor's width.
          view: panes === undefined ? linkView : { ...linkView, panes },
        };
  }, [engine, keptTick, link, linkValues, linkView, panes, seed]);
  const snapshotOfState = tick === undefined && saved === undefined ? undefined : keepable;
  const addressState = useDebounced(snapshotOfState, ADDRESS_DELAY_MS);
  // An edit too large for a link is said in the events when the state first outgrows a link, not again on each change while it stays too large.
  const tooLarge = useRef(false);
  useEffect(() => {
    if (addressState === undefined) {
      return;
    }
    void writeStateAddress(addressState, saved).then((readiness) => {
      if (!readiness.ok && !tooLarge.current) {
        log("problem", readiness.reason);
      }
      tooLarge.current = !readiness.ok;
    });
  }, [addressState, saved]);
  // Every copy of the link (the stage's button, the status bar's, the palette's) writes the state shown now, not the address of a moment ago.
  const latestState = useRef(snapshotOfState);
  useEffect(() => {
    latestState.current = snapshotOfState;
  }, [snapshotOfState]);
  useEffect(
    () =>
      provideLink(async () => {
        const state = latestState.current;

        if (state === undefined) {
          return { ok: true };
        }
        const written = await writeStateAddress(state, saved);

        return saved === undefined ? written : wholeLink(state);
      }),
    [saved],
  );

  const togglePlay = useCallback(() => {
    if (stuck) {
      return;
    }
    send(playing ? { type: "pause" } : { ticksPerSecond: speed, type: "play" });
  }, [playing, send, speed, stuck]);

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
        if (!stuck) {
          send({ type: "step" });
        }
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        send({ type: "back" });
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [send, stuck, togglePlay]);

  // The button that keeps the model goes once it is kept, and with it the focus it held, which what takes its place is given.
  const kept = useRef<HTMLDivElement>(null);
  const keeping = useRef(false);
  useEffect(() => {
    if (saved !== undefined && keeping.current && document.activeElement === document.body) {
      kept.current?.focus();
    }
  }, [saved]);

  let beside: ReactNode;
  if (keep !== undefined) {
    beside = (
      <Button
        className={headerAction}
        // The state to keep is read from the worker's first frame or its first failure, so there is nothing to keep before it.
        disabled={keepable === undefined}
        leftSection={<IconDeviceFloppy aria-hidden size={KEEP_ICON} />}
        onClick={() => {
          if (keepable !== undefined) {
            keeping.current = true;
            keep.onKeep(keepable);
          }
        }}
        size="compact-xs"
        variant="light"
      >
        {keep.label}
      </Button>
    );
  } else if (saved !== undefined) {
    beside = (
      <Badge color="moss" ref={kept} size="sm" tabIndex={-1} variant="light">
        In My models
      </Badge>
    );
  }
  const sizes = shownSpace?.axisSizes;
  const compactControls = useMediaQuery(COMPACT_QUERY, false, { getInitialValueInEffect: false });
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const layers = ready?.layers ?? [];
  const agentLayers = ready?.agentLayers ?? [];
  const layer = layers[view.layer];
  // The last frame is held until the worker answers a change of layer, and a frame of another space is not a picture of this layer: until its own arrives, the stage waits.
  const pictured =
    frame !== undefined && ready !== undefined && drawnSpace(ready, frame.view.layer) === shownSpace
      ? layer
      : undefined;
  const world =
    frame !== undefined &&
    pictured !== undefined &&
    view.world !== undefined &&
    frame.mode !== "slice"
      ? { frame, layer: pictured, world: view.world }
      : undefined;
  // A narrow page scrolls, so a readout has room under the world there, where over a small drawing it would hide what was picked.
  const readoutBelow = world === undefined || narrow;

  return (
    <>
      <Stage
        actions={{
          back: () => {
            send({ type: "back" });
          },
          clearReadout,
          copyLink: () => {
            void copyLink();
          },
          pickCell,
          reroll: () => {
            setBuild({ ...build, seed: Math.floor(Math.random() * SEED_RANGE) });
          },
          seek: (next) => {
            send({ tick: next, type: "seek" });
          },
          setSeed: (next) => {
            setBuild({ ...build, seed: Math.min(SEED_MAX, Math.max(0, Math.trunc(next))) });
          },
          setSpeed: (next) => {
            setSpeed(next);
            speedNow.current = next;
            if (playing) {
              send({ ticksPerSecond: next, type: "play" });
            }
          },
          step: () => {
            send({ type: "step" });
          },
          stopSeek: () => {
            send({ type: "pause" });
          },
          togglePlay,
        }}
        cells={cells}
        state={{
          agentLayers,
          beside,
          error,
          fallback:
            fallback === undefined || shownSpace === undefined || shownSpace.modes.length <= 1
              ? undefined
              : fallback,
          frame,
          hexagonal: shownSpace?.space.kind === "hex",
          layer: pictured,
          model,
          playing,
          readout: readoutBelow ? readout : undefined,
          seed,
          seeking,
          speed,
          startFailed: didNotStart({ error, failure, tick: frame?.tick }),
          stoppedAt: failure?.tick,
          stuck,
          view,
          waiting: BUILDING[printed?.language ?? "typescript"],
          worldControls:
            compactControls && shownSpace !== undefined ? (
              <WorldControls
                compact
                drawable={drawable}
                modes={shownSpace.modes}
                onChange={updateView}
                sizes={sizes ?? []}
                view={view}
              />
            ) : undefined,
          worldView:
            world === undefined ? undefined : (
              <WorldViewCanvas
                agentLayers={agentLayers}
                cells={view.cells}
                frame={world.frame}
                globe={shownSpace?.globe}
                layer={world.layer}
                onCamera={(camera) => {
                  updateView({ ...view, world: { ...world.world, camera } });
                }}
                onClearReadout={clearReadout}
                onFailure={failWorld}
                onPickAgent={setAgentReadout}
                onPickCell={pickCell}
                onSelectSegment={selectSegment}
                onWork={setRenderWork}
                readout={readoutBelow ? undefined : readout}
                topopolis={ring}
                world={world.world}
              />
            ),
        }}
      />
      <InSlot name="parameters">
        <ParametersPanel
          model={shown}
          experiment={experiment}
          onChange={(next) => {
            setBuild({ ...build, values: next });
          }}
          values={values}
        />
      </InSlot>
      <InSlot name="layers">
        <LayersPanel
          agentLayers={agentLayers}
          controlsBesidePicture={compactControls}
          drawable={drawable}
          modes={shownSpace?.modes}
          onSimulateSegment={simulateSegment}
          frame={frame}
          layers={layers}
          onChange={changeLayers}
          sizes={sizes}
          topopolis={shownSpace?.topopolis}
          view={view}
        />
      </InSlot>
      <InSlot name="inspector">
        <InspectorPanel
          agentLayers={agentLayers}
          frame={frame}
          model={model}
          onClearReadout={clearReadout}
          onPickCell={pickCell}
          reached={seeking?.tick}
          readout={readout}
          renderWork={world === undefined ? undefined : renderWork}
          seed={seed}
          shownLayer={layer?.label}
          space={shownSpace?.space}
          tier={shownSpace?.tier}
          topopolis={shownSpace?.topopolis}
          trace={trace}
        />
      </InSlot>
      <InSlot name="plots">
        <PlotsPanel frame={frame} />
      </InSlot>
      <InSlot name="table">
        <RunTable frame={frame} modelId={model.id} />
      </InSlot>
    </>
  );
}
