import { useMediaQuery } from "@mantine/hooks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { defaultCamera, deflateCodec, encodeState, normaliseView } from "@mearman/motes/web";
import type { ModelReference, ViewerState, ViewOptions } from "@mearman/motes/web";
import { LinkPayloadError } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { replaceAddress } from "../hooks/replace-address.ts";
import { useDebounced } from "../hooks/use-debounced.ts";
import { useRunner } from "../hooks/use-runner.ts";
import { templates } from "../templates.ts";
import { runHash } from "../route.ts";
import { useLinkPanes } from "../document-editor/pane-choice.ts";
import { shownModel, valuesFor } from "../runtime/printed.ts";
import type { PrintedModel } from "../runtime/printed.ts";
import { copyLink, provideLink } from "../workbench/commands.tsx";
import type { LinkReadiness } from "../workbench/commands.tsx";
import { log } from "../workbench/output-log.ts";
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
import { supportsWebGL2 } from "./world-view/renderer.ts";
import type { RenderWork } from "./world-view/renderer.ts";
import { COMPACT_QUERY, WorldControls } from "./world-view/world-controls.tsx";
import { cellReadout, fitWorldView, openingView } from "./world-view/view-model.ts";
import type { Readout } from "./world-view/view-model.ts";
import { WorldViewCanvas } from "./world-view/world-view.tsx";

/** The properties of the viewer. */
interface ViewerProps {
  /** The model. */
  readonly model: ModelDefinition;
  /** The state to open it at: parameters, seed, tick and view. */
  readonly initial: ViewerState;
  /** The program run in place of the registry's model: the one a block model's edited document prints, or a model written as code, which the link then carries; or undefined to run the registry's. */
  readonly printed?: PrintedModel | undefined;
  /** The edited document the link carries while it means something other than the model's template, or undefined while the link names the registered model alone. */
  readonly document?: MotesDocument | undefined;
}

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
 * @returns Whether a link holds it: an edited document too large for one leaves the address as it was and gives the reason.
 */
async function writeStateAddress(state: ViewerState): Promise<LinkReadiness> {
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
 * Runs a model and shows it across the workbench: the stage in place, and the parameters, layers, inspector, plots and run table in the workbench's slots, each drawn from this one state so every pane acts on the same running model. The address bar always holds the whole state, rewritten in place and never pushed, so copying it from the bar or with the button gives a link that reopens the system at the same tick.
 * @param props - The model and the state to open at.
 * @returns The viewer.
 */
export function Viewer(props: ViewerProps): ReactElement {
  const { document, initial, model, printed } = props;
  const { clearInspection, send, snapshot } = useRunner();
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
  const { error, frame, inspection, ready } = snapshot;
  // The number of lattice axes of the last system built. A rebuild on another number (a model's dimensions changed in its parameters, or restored by Reset defaults) shows the new space as a link to it opens, not the old space's axes and coordinates clamped into it; the first build keeps the view of the link.
  const [builtAxes, setBuiltAxes] = useState<number | undefined>();
  if (ready !== undefined && ready.axisSizes.length !== builtAxes) {
    setBuiltAxes(ready.axisSizes.length);
    if (builtAxes !== undefined) {
      setRawView(openingView(rawView, ready));
    }
  }
  const { seed } = build;
  // The parameters the panel lists and the values it shows follow the document once it is edited, not the registered model.
  const shown = useMemo(() => shownModel(model, printed), [model, printed]);
  const values = useMemo(
    () => (printed === undefined ? build.values : valuesFor(shown, build.values)),
    [build.values, printed, shown],
  );
  // A link that names the registered model holds only the parameters that model has; a link that carries the code or the edited document holds their own.
  const linkValues = useMemo(
    () =>
      printed === undefined || printed.origin === "code" || document !== undefined
        ? values
        : Object.fromEntries(Object.entries(values).filter(([name]) => name in model.parameters)),
    [document, model.parameters, printed, values],
  );
  const [firstBuild] = useState(build);
  const [firstPrinted] = useState(printed);

  // A link may be edited by hand or made for another shape of lattice, so the view is fitted to the system once its axes are known; its three-dimensional part is drawn only where the space offers it and the browser can, and the link keeps the one asked for either way.
  const view = useMemo(() => {
    if (ready === undefined) {
      return rawView;
    }
    const normalised = normaliseView(
      rawView,
      ready.axisSizes,
      ready.layers.length,
      ready.agentLayers.length,
    );
    const segment =
      ready.topopolis !== undefined && normalised.segment !== undefined
        ? Math.min(Math.max(0, ready.topopolis.segments - 1), Math.max(0, normalised.segment))
        : normalised.segment;

    return {
      ...normalised,
      ...(segment === undefined ? {} : { segment }),
      world: fitWorldView(rawView.world, ready, drawable),
    };
  }, [drawable, rawView, ready]);
  const linkView = useMemo(
    () =>
      ready === undefined ? rawView : { ...view, world: fitWorldView(rawView.world, ready, true) },
    [rawView, ready, view],
  );
  const readout = agentReadout ?? (inspection === undefined ? undefined : cellReadout(inspection));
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
  const selectSegment = useCallback(
    (segment: number) => {
      const current = viewNow.current;
      updateView({
        ...current,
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
    },
    [updateView],
  );
  const simulateSegment = useCallback((segment: number) => {
    setBuild((previous) => ({
      ...previous,
      values: { ...previous.values, focusSegment: segment },
    }));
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

  const playing = frame?.playing === true;
  useEffect(() => {
    wasPlaying.current = playing;
  }, [playing]);

  const tick = frame?.tick;
  const panes = useLinkPanes();
  const engine = initial.engine;
  const modelId = model.id;
  const code = printed?.origin === "code" ? printed.source : undefined;
  const snapshotOfState = useMemo((): ViewerState | undefined => {
    let reference: ModelReference = { id: modelId, kind: "id" };
    if (code !== undefined) {
      reference = { kind: "source", source: code };
    } else if (document !== undefined) {
      reference = { document, id: modelId, kind: "document" };
    }

    return tick === undefined
      ? undefined
      : {
          engine,
          model: reference,
          seed,
          tick,
          values: linkValues,
          // The editor's views ride in the link when they are not what the first visit shows at the editor's width.
          view: panes === undefined ? linkView : { ...linkView, panes },
        };
  }, [code, document, engine, linkValues, linkView, modelId, panes, seed, tick]);
  const addressState = useDebounced(snapshotOfState, ADDRESS_DELAY_MS);
  // An edit too large for a link is said in the events when the state first outgrows a link, not again on each change while it stays too large.
  const tooLarge = useRef(false);
  useEffect(() => {
    if (addressState === undefined) {
      return;
    }
    void writeStateAddress(addressState).then((readiness) => {
      if (!readiness.ok && !tooLarge.current) {
        log("problem", readiness.reason);
      }
      tooLarge.current = !readiness.ok;
    });
  }, [addressState]);
  // Every copy of the link (the stage's button, the status bar's, the palette's) writes the state shown now, not the address of a moment ago.
  const latestState = useRef(snapshotOfState);
  useEffect(() => {
    latestState.current = snapshotOfState;
  }, [snapshotOfState]);
  useEffect(
    () =>
      provideLink(async () => {
        const state = latestState.current;

        return state === undefined ? { ok: true } : writeStateAddress(state);
      }),
    [],
  );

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

  const sizes = ready?.axisSizes;
  const compactControls = useMediaQuery(COMPACT_QUERY, false, { getInitialValueInEffect: false });
  const layers = ready?.layers ?? [];
  const agentLayers = ready?.agentLayers ?? [];
  const layer = layers[view.layer];
  const world =
    frame !== undefined && layer !== undefined && view.world !== undefined && frame.mode !== "slice"
      ? { frame, layer, world: view.world }
      : undefined;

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
          togglePlay,
        }}
        cells={cells}
        state={{
          agentLayers,
          error,
          fallback:
            fallback === undefined || ready === undefined || ready.modes.length <= 1
              ? undefined
              : fallback,
          frame,
          layer,
          model,
          playing,
          readout: world === undefined ? readout : undefined,
          seed,
          speed,
          view,
          worldControls:
            compactControls && ready?.modes !== undefined ? (
              <WorldControls
                compact
                drawable={drawable}
                modes={ready.modes}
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
                globe={ready?.globe}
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
                readout={readout}
                topopolis={ready?.topopolis}
                world={world.world}
              />
            ),
        }}
      />
      <InSlot name="parameters">
        <ParametersPanel
          model={shown}
          searchable={code === undefined}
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
          modes={ready?.modes}
          onSimulateSegment={simulateSegment}
          frame={frame}
          layers={layers}
          onChange={updateView}
          sizes={sizes}
          topopolis={ready?.topopolis}
          view={view}
        />
      </InSlot>
      <InSlot name="inspector">
        <InspectorPanel
          agentLayers={agentLayers}
          frame={frame}
          model={model}
          onClearReadout={clearReadout}
          readout={readout}
          renderWork={world === undefined ? undefined : renderWork}
          seed={seed}
          sizes={sizes}
          topopolis={ready?.topopolis}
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
