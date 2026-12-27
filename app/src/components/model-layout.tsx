import { Box, Group, SegmentedControl, Tabs } from "@mantine/core";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { PANEL_LABELS } from "../workbench/dock-labels.ts";
import { DockTabs, MoveMenu, useMoveKeys } from "../workbench/dock-tabs.tsx";
import { DROP_STRIP, useTabDrag } from "../workbench/dock-drag.tsx";
import { takesFocus } from "../workbench/panel-focus.ts";
import { WORLD_TAB } from "../workbench/dock-layout.ts";
import type { Panel } from "../workbench/dock-layout.ts";
import { NARROW_QUERY, useLayout } from "../workbench/layout.tsx";
import type { LayoutActions } from "../workbench/layout.tsx";
import type { Layout } from "../workbench/dock-layout.ts";
import { GrowContext } from "../document-editor/grow.ts";
import type { Grow, MakeRoom } from "../document-editor/grow.ts";
import { SOURCE_WIDTH, STAGE_MIN_PX } from "../workbench/sizes.ts";
import { Splitter } from "../workbench/splitter.tsx";
import { useSourceAsked } from "../workbench/trace-store.ts";
import { Docked, RUN_SLOT, Slot } from "../workbench/slots.tsx";
import { tabPanel } from "../workbench/workbench.css.ts";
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

/** What a narrow screen shows of the model page, one at a time. */
type NarrowPane = "source" | "stage";

/** What a model's page lays out: its stage, which runs it, and its source. */
export interface ModelParts {
  /** What the main area shows of the model: the world, or what stands in its place. */
  readonly stage: ReactNode;
  /** The model's source, docked where the user puts it. */
  readonly source: ReactNode;
  /** What a narrow screen, which shows the stage or the source and not both, opens on; the stage unless given. */
  readonly opensOn?: NarrowPane;
}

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

/** The properties of {@link DraggedChoice}. */
interface DraggedChoiceProps {
  readonly panel: Panel;
}

/**
 * A panel's choice in the main area's switch, which shows the panel when clicked and is dragged with the mouse to another dock, as a dock's tab is.
 * @param props - The panel.
 * @returns The choice's label.
 */
function DraggedChoice(props: DraggedChoiceProps): ReactElement {
  const onPointerDown = useTabDrag(props.panel);

  return <span onPointerDown={onPointerDown}>{PANEL_LABELS[props.panel]}</span>;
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
    <Group
      className={paneSwitch}
      gap="xs"
      {...{ [DROP_STRIP]: "main" }}
      onKeyDownCapture={onKeyDownCapture}
      wrap="nowrap"
    >
      <SegmentedControl
        aria-label="Show"
        data={[
          { label: "World", value: WORLD_TAB },
          ...panels.map((panel) => ({
            label: <DraggedChoice panel={panel} />,
            value: panel,
          })),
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

/** What the model layout measures of the main area and the right dock, for {@link sourceGrow}. */
interface PanesSize {
  /** The width of the area the world and the right dock share, in pixels; zero until it is measured. */
  readonly panesWidth: number;
  /** Whether the right dock is shown. */
  readonly rightShown: boolean;
  /** The right dock's width, in pixels. */
  readonly rightWidth: number;
  /** The widest the right dock may be beside the world's least width, in pixels. */
  readonly rightMax: number;
}

/** What the changes to the page that widen the source read as on their buttons, and what each leaves different. */
const MAKING_ROOM = {
  hide: { effect: "with the side panel hidden", label: "Hide the side panel" },
  move: {
    effect: "in the main area, in place of the world",
    label: "Move the source to the main area",
  },
  moveAndHide: {
    effect: "in the main area, in place of the world, with the side panel hidden",
    label: "Move the source to the main area and hide the side panel",
  },
} as const;

/**
 * The changes that move the source out of a dock at the side of the page into the main area, where it shows in turn with the world: on its own, and with the side panel hidden too.
 * @param layout - The workbench's layout.
 * @param sizes - What the page measures.
 * @param from - The width of the dock the source is in, in pixels.
 * @returns The changes, the one that disturbs the page least first.
 */
function movesToMain(
  layout: Layout & LayoutActions,
  sizes: PanesSize,
  from: number,
): readonly MakeRoom[] {
  // A right dock that holds other panels stays open beside the main area.
  const othersRight = sizes.rightShown && layout.panels.right.some((panel) => panel !== "source");
  const main = sizes.panesWidth - (othersRight ? sizes.rightWidth : 0);
  const move = (): void => {
    layout.place("source", "main");
  };
  const alone = { ...MAKING_ROOM.move, make: move, room: main - from };
  if (layout.side === undefined) {
    return [alone];
  }

  return [
    alone,
    {
      ...MAKING_ROOM.moveAndHide,
      make: () => {
        move();
        layout.toggleSidePanel();
      },
      room: main + layout.sideWidth - from,
    },
  ];
}

/** A place that cannot be widened on its own, only by a change to the page around it. */
const FIXED_PLACE = {
  room: 0,
  widen: () => {
    throw new Error("The source's place has no room to widen it into");
  },
} as const;

/**
 * How the source's place can be widened for another of its views. The right dock grows up to the width that leaves the world its least; hiding the side panel gives the main area, and so the right dock or the source docked below or in the main area, the side panel's width; and a source docked at either side can move to the main area.
 * @param layout - The workbench's layout.
 * @param sizes - What the page measures.
 * @returns How the source's place can grow.
 */
function sourceGrow(layout: Layout & LayoutActions, sizes: PanesSize): Grow {
  const sideOpen = layout.side !== undefined;
  const place = {
    undoable: layout.undoable,
    widest:
      sizes.panesWidth === 0 ? undefined : sizes.panesWidth + (sideOpen ? layout.sideWidth : 0),
  } as const;
  const dock = layout.placement.source;
  // A source at the side of the page has the area beside it to move into, which has no width to report until it is measured; below the stage or in the main area there is nothing to measure.
  if (dock === "left" || dock === "right") {
    if (sizes.panesWidth === 0) {
      return { ...FIXED_PLACE, ...place, changes: [], measured: false };
    }
    if (dock === "left") {
      return {
        ...FIXED_PLACE,
        ...place,
        changes: movesToMain(layout, sizes, layout.sideWidth),
        measured: true,
      };
    }
    const widen = (pixels: number): void => {
      layout.setRightWidth(sizes.rightWidth + pixels);
    };
    const widestWithoutSide = Math.min(
      SOURCE_WIDTH.max,
      sizes.panesWidth + layout.sideWidth - STAGE_MIN_PX,
    );
    const hide: MakeRoom = {
      ...MAKING_ROOM.hide,
      make: (pixels) => {
        layout.toggleSidePanel();
        widen(pixels);
      },
      room: widestWithoutSide - sizes.rightWidth,
    };

    return {
      ...place,
      changes: [...(sideOpen ? [hide] : []), ...movesToMain(layout, sizes, sizes.rightWidth)],
      measured: true,
      room: Math.max(0, sizes.rightMax - sizes.rightWidth),
      widen,
    };
  }

  // Below the stage or in the main area the source is as wide as the main area, which only hiding the side panel widens.
  return {
    ...FIXED_PLACE,
    ...place,
    changes: sideOpen
      ? [{ ...MAKING_ROOM.hide, make: layout.toggleSidePanel, room: layout.sideWidth }]
      : [],
    measured: true,
  };
}

/**
 * Lays a model out across the workbench: its stage in the main area, and its source where the user docks it (on the right of the world with a separator between them, in the bottom panel, or as a tab of the main area). A narrow screen shows the stage with the model's panels as tabs under it, or the source.
 * @param props - The stage and the source, and which a narrow screen opens on.
 * @returns The layout.
 */
export function ModelLayout(props: ModelParts): ReactElement {
  const layout = useLayout();
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const [narrowPane, setNarrowPane] = useState<NarrowPane>(props.opensOn ?? "stage");
  // A narrow screen brings the source forward when it is asked for from the world.
  const sourceAsked = useSourceAsked();
  const [sourceShown, setSourceShown] = useState(sourceAsked);
  if (sourceAsked !== sourceShown) {
    setSourceShown(sourceAsked);
    setNarrowPane("source");
  }
  const rightId = useId();
  const { ref: panesRef, width: panesWidth } = useElementSize();
  const narrowTabsRef = useRef<HTMLDivElement>(null);
  const mainPanels = layout.panels.main;
  const mainActive = layout.active.main;
  // Which panes the main area shows: on a narrow screen the one picked; otherwise the world or the panel docked in the main area that is shown, beside the right dock while it is open.
  const stageShown = narrow ? narrowPane === "stage" : mainActive === "world";
  const rightShown = !narrow && layout.rightOpen && layout.panels.right.length > 0;
  // The right dock's width as the user set it, narrowed while the area cannot also hold the world at its least width. An area not yet measured has no width to take that from, so its separator is bounded by the source's own greatest width and not by a least width that would hold its value outside its limits.
  const rightMax =
    panesWidth === 0
      ? SOURCE_WIDTH.max
      : Math.max(SOURCE_WIDTH.min, Math.min(SOURCE_WIDTH.max, panesWidth - STAGE_MIN_PX));
  const rightWidth = Math.min(layout.rightWidth, panesWidth === 0 ? layout.rightWidth : rightMax);
  // The dock's width is set in CSS, capped there to leave the world its least width, so it is right from the first paint and nothing beside the run controls moves once the area is measured; the measurement only bounds the separator.
  const rightCss = `max(${String(SOURCE_WIDTH.min)}px, min(${String(layout.rightWidth)}px, calc(100% - ${String(STAGE_MIN_PX)}px)))`;
  const grow = sourceGrow(layout, { panesWidth, rightMax, rightShown, rightWidth });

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
          {props.stage}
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
      <GrowContext value={grow}>
        <Docked name="source">{props.source}</Docked>
      </GrowContext>
    </div>
  );
}
