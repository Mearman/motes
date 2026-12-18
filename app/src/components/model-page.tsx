import { Box, Group, SegmentedControl, Tabs } from "@mantine/core";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import { lazy, Suspense, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { usePaneChoice } from "../document-editor/pane-choice.ts";
import { panesOfLetters } from "../document-editor/panes.ts";
import { openRoute } from "../open.ts";
import { printedModel } from "../runtime/printed.ts";
import type { PrintedModel } from "../runtime/printed.ts";
import type { MotesDocument } from "@mearman/motes/document";
import type { Opened } from "../open.ts";
import type { Route } from "../route.ts";
import { PANEL_LABELS } from "../workbench/dock-labels.ts";
import { DockTabs, MoveMenu, useMoveKeys } from "../workbench/dock-tabs.tsx";
import { takesFocus } from "../workbench/panel-focus.ts";
import { WORLD_TAB } from "../workbench/dock-layout.ts";
import { NARROW_QUERY, useLayout } from "../workbench/layout.tsx";
import { SOURCE_WIDTH, STAGE_MIN_PX } from "../workbench/sizes.ts";
import { log } from "../workbench/output-log.ts";
import { Splitter } from "../workbench/splitter.tsx";
import { Docked, RUN_SLOT, Slot } from "../workbench/slots.tsx";
import { setOpenModel } from "../workbench/status-store.ts";
import { tabPanel } from "../workbench/workbench.css.ts";
import { Contained } from "./error-boundary.tsx";
import type { ModelSource as ModelSourceComponent } from "./model-source.tsx";
import { EditorSkeleton, ModelSkeleton, ProblemState } from "./states.tsx";
import {
  fullPane,
  narrowPanes,
  narrowStage,
  narrowTab,
  narrowTabList,
  narrowTabs,
  page,
  panes,
  paneSwitch,
  rightDock,
  runHost,
  stagePane,
} from "./pages.css.ts";
import { Viewer } from "./viewer.tsx";

/**
 * The model's source in the block editor, loaded apart from the viewer: the editor brings Blockly and the TypeScript compiler, which the viewer does not need. React keeps a failed load, so trying again needs a new component.
 * @returns The lazily loaded component.
 */
function lazySource(): LazyExoticComponent<typeof ModelSourceComponent> {
  return lazy(async () => {
    const module = await import("./model-source.tsx");

    return { default: module.ModelSource };
  });
}

/** The properties of the model page. */
interface ModelPageProps {
  /** A route that names a model or holds a stored state. */
  readonly route: Extract<Route, { kind: "model" | "run" }>;
}

/** What a narrow screen shows of the model page, one at a time. */
type NarrowPane = "source" | "stage";

const NARROW_PANES: readonly { readonly label: string; readonly value: NarrowPane }[] = [
  { label: "World", value: "stage" },
  { label: "Source", value: "source" },
];

function isNarrowPane(value: string): value is NarrowPane {
  return NARROW_PANES.some((pane) => pane.value === value);
}

/** The model's panels as tabs under the world, each named by its visible label (WCAG 2.5.3 Label in Name), for a narrow screen, where the side and bottom panels are drawers: the parameters are on screen with the run controls, never behind a menu. */
const NARROW_TABS = [
  { label: "Params", value: "parameters" },
  { label: "Layers", value: "layers" },
  { label: "Inspect", value: "inspector" },
  { label: "Plots", value: "plots" },
  { label: "Table", value: "table" },
] as const;

/** The properties of {@link Source}. */
interface SourceProps {
  readonly model: ModelDefinition;
  /** Called with each new document an edit of a block model makes. */
  readonly onDocument: (document: MotesDocument) => void;
}

/**
 * The model's source, as blocks or as code.
 * @param props - The model.
 * @returns The source.
 */
function Source(props: SourceProps): ReactElement {
  const [ModelSource, setModelSource] = useState(lazySource);

  return (
    <Contained
      name="The editor"
      onRetry={() => {
        setModelSource(lazySource);
      }}
    >
      <Suspense fallback={<EditorSkeleton />}>
        <ModelSource model={props.model} onDocument={props.onDocument} />
      </Suspense>
    </Contained>
  );
}
/**
 * The switch between the world and the panels docked in the main area, with the menu that moves the panel shown; nothing while no panel is docked there.
 * @returns The switch, or nothing.
 */
function MainSwitch(): ReactElement | undefined {
  const layout = useLayout();
  const panels = layout.panels.main;
  const activePanel = panels.find((panel) => panel === layout.active.main);
  const switchRef = useRef<HTMLDivElement>(null);
  const onKeyDownCapture = useMoveKeys(() => activePanel);
  // A panel moved here from the keyboard keeps the keyboard's focus, on the switch's choice for it.
  useEffect(() => {
    if (activePanel !== undefined && takesFocus(activePanel)) {
      switchRef.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    }
  }, [activePanel]);
  if (panels.length === 0) {
    return undefined;
  }

  return (
    <Group className={paneSwitch} gap="xs" onKeyDownCapture={onKeyDownCapture} wrap="nowrap">
      <SegmentedControl
        aria-label="Show"
        data={[
          { label: "World", value: WORLD_TAB },
          ...panels.map((panel) => ({ label: PANEL_LABELS[panel], value: panel })),
        ]}
        onChange={(value) => {
          const panel = panels.find((each) => each === value);
          layout.showTab("main", panel ?? WORLD_TAB);
        }}
        ref={switchRef}
        size="xs"
        value={layout.active.main}
      />
      {activePanel === undefined ? undefined : <MoveMenu panel={activePanel} />}
    </Group>
  );
}

/**
 * Opens a route to a model and lays it out across the workbench: the world on the stage in the main area, the parameters, layers and inspector in the side panel's model view, the plots and run table in the bottom panel, and the source where the user docks it (on the right of the world with a separator between them, in the bottom panel, or as a tab of the main area). A narrow screen shows the world with the model's panels as tabs under it, or the source. Everything stays mounted, so moving a pane never stops the simulation or loses an edit.
 * @param props - The route.
 * @returns The page.
 */
export function ModelPage(props: ModelPageProps): ReactElement {
  const { route } = props;
  const [opened, setOpened] = useState<Opened>();
  const layout = useLayout();
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const [narrowPane, setNarrowPane] = useState<NarrowPane>("stage");
  const rightId = useId();
  const [, choosePanes] = usePaneChoice();
  const chooseLinkPanes = useEffectEvent((letters: string) => {
    choosePanes(panesOfLetters(letters));
  });
  // An edit of a block model's document runs on the stage as the program it prints, from then on.
  const [printed, setPrinted] = useState<PrintedModel>();
  const { ref: panesRef, width: panesWidth } = useElementSize();
  const narrowTabsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    void openRoute(route).then((result) => {
      if (current) {
        // A link that names the editor's views opens with them chosen, before the editor is drawn.
        const letters = result.kind === "open" ? result.state.view.panes : undefined;
        if (letters !== undefined) {
          chooseLinkPanes(letters);
        }
        setOpened(result);
      }
    });

    return () => {
      current = false;
    };
  }, [route]);

  // Opening a model from the list of models turns the side panel to the model's own view, where its parameters are; a panel set to another view or collapsed is left as it is.
  const revealModel = useEffectEvent(() => {
    if (layout.side === "models") {
      layout.showSide("model");
    }
  });

  useEffect(() => {
    if (opened === undefined) {
      return undefined;
    }
    if (opened.kind === "problem") {
      log("problem", `${opened.title}: ${opened.message}`);

      return undefined;
    }
    setOpenModel({ engine: opened.state.engine, id: opened.model.id, title: opened.model.title });
    log("info", `Opened ${opened.model.title}.`);
    revealModel();

    return () => {
      setOpenModel(undefined);
    };
  }, [opened]);

  if (opened === undefined) {
    return <ModelSkeleton />;
  }
  if (opened.kind === "problem") {
    return <ProblemState message={opened.message} title={opened.title} />;
  }
  const { model, state } = opened;
  const mainPanels = layout.panels.main;
  const mainActive = layout.active.main;
  // Which panes the main area shows: on a narrow screen the one picked; otherwise the world or the panel docked in the main area that is shown, beside the right dock while it is open.
  const stageShown = narrow ? narrowPane === "stage" : mainActive === "world";
  const rightShown = !narrow && layout.rightOpen && layout.panels.right.length > 0;
  // The right dock's width as the user set it, narrowed while the area cannot also hold the world at its least width.
  const rightMax = Math.max(
    SOURCE_WIDTH.min,
    Math.min(SOURCE_WIDTH.max, panesWidth - STAGE_MIN_PX),
  );
  const rightWidth = Math.min(layout.rightWidth, panesWidth === 0 ? layout.rightWidth : rightMax);
  // The dock's width is set in CSS, capped there to leave the world its least width, so it is right from the first paint and nothing beside the run controls moves once the area is measured; the measurement only bounds the separator.
  const rightCss = `max(${String(SOURCE_WIDTH.min)}px, min(${String(layout.rightWidth)}px, calc(100% - ${String(STAGE_MIN_PX)}px)))`;

  return (
    <div className={page}>
      <Slot className={runHost} name={RUN_SLOT} />
      {narrow ? (
        <SegmentedControl
          aria-label="Show"
          className={paneSwitch}
          data={[...NARROW_PANES]}
          fullWidth
          onChange={(value) => {
            if (isNarrowPane(value)) {
              setNarrowPane(value);
            }
          }}
          size="xs"
          value={narrowPane}
        />
      ) : (
        <MainSwitch />
      )}
      <div className={narrow ? narrowPanes : panes} ref={panesRef}>
        <section
          aria-label="Model pane"
          className={
            narrow ? narrowStage : rightShown || mainPanels.length > 0 ? stagePane : fullPane
          }
          hidden={!stageShown}
        >
          <Viewer initial={state} model={model} printed={printed} />
        </section>
        {narrow ? (
          <Tabs
            className={narrowTabs}
            defaultValue="parameters"
            hidden={narrowPane !== "stage"}
            keepMounted
            ref={narrowTabsRef}
          >
            <Tabs.List className={narrowTabList}>
              {NARROW_TABS.map((tab) => (
                <Tabs.Tab
                  className={narrowTab}
                  key={tab.value}
                  onClick={() => {
                    // The tabs sit under a world that fills the screen, in a column that scrolls as a whole: pressing one takes the column to its tab row, so the panel it opens is what is on screen. A tab already open is pressed to the same effect.
                    narrowTabsRef.current?.scrollIntoView({ block: "start" });
                  }}
                  size="xs"
                  value={tab.value}
                >
                  {tab.label}
                </Tabs.Tab>
              ))}
            </Tabs.List>
            {NARROW_TABS.map((tab) => (
              <Tabs.Panel className={tabPanel} key={tab.value} value={tab.value}>
                <Slot name={tab.value} />
              </Tabs.Panel>
            ))}
          </Tabs>
        ) : undefined}
        {narrow ? (
          <section aria-label="Source pane" className={fullPane} hidden={narrowPane !== "source"}>
            <Slot name="source" />
          </section>
        ) : (
          mainPanels.map((panel) => (
            <section
              aria-label={`${PANEL_LABELS[panel]} pane`}
              className={fullPane}
              hidden={mainActive !== panel}
              key={panel}
            >
              <Slot name={panel} />
            </section>
          ))
        )}
        {rightShown ? (
          <>
            <Splitter
              controls={rightId}
              direction={-1}
              label="Resize the right panel"
              onResize={layout.setRightWidth}
              orientation="vertical"
              size={{ max: rightMax, min: SOURCE_WIDTH.min, value: rightWidth }}
            />
            <Box className={rightDock} w={rightCss}>
              <DockTabs
                dock="right"
                hideLabel="Hide the right panel"
                id={rightId}
                label="Right panel"
                onHide={() => {
                  layout.hide("right");
                }}
              />
            </Box>
          </>
        ) : undefined}
      </div>
      <Docked name="source">
        <Source
          model={model}
          onDocument={(document) => {
            setPrinted(printedModel(document));
          }}
        />
      </Docked>
    </div>
  );
}
