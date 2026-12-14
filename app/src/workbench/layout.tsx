import { em } from "@mantine/core";
import { useLocalStorage, useMediaQuery } from "@mantine/hooks";
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { useWorkbenchStatus } from "./status-store.ts";
import {
  BOTTOM_HEIGHT,
  BOTTOM_SOURCE_HEIGHT,
  HEADER_HEIGHT,
  PANES_PX,
  SIDE_WIDTH,
  SOURCE_BELOW_SHARE,
  SOURCE_TWO_VIEWS_PX,
  SOURCE_WIDTH,
  STATUS_HEIGHT,
  THREE_COLUMNS_PX,
  TWO_VIEWS_PX,
} from "./sizes.ts";

/** The views of the side panel, each opened from the activity bar; `model` holds the open model's parameters, layers and inspector, and shows only while a model is open. */
export const SIDE_VIEWS = ["models", "model", "experiments", "settings", "help"] as const;
/** A view of the side panel. */
export type SideView = (typeof SIDE_VIEWS)[number];

/** How a model page shares its area between the running model and its source: the model alone, both side by side, or the source alone. */
export const MODEL_VIEWS = ["stage", "split", "source"] as const;
/** A way of sharing the model page. */
export type ModelView = (typeof MODEL_VIEWS)[number];

/** Where the source is docked: beside the world on the right, in the bottom panel, or in the main area as a tab beside the world. */
export const SOURCE_DOCKS = ["right", "bottom", "main"] as const;
/** A place the source docks. */
export type SourceDock = (typeof SOURCE_DOCKS)[number];

/** The tabs of the model view in the side panel. */
export const MODEL_TABS = ["parameters", "layers", "inspector"] as const;
/** A tab of the model view. */
export type ModelTab = (typeof MODEL_TABS)[number];

/** The tabs of the bottom panel: the model's plots and run table, the workbench's events, and the source when it is docked there. */
export const BOTTOM_TABS = ["plots", "table", "events", "source"] as const;
/** A tab of the bottom panel. */
export type BottomTab = (typeof BOTTOM_TABS)[number];

/** The views of a program the source editor offers. */
export const EDITOR_VIEWS = ["blocks", "code", "split"] as const;
/** A view of the program. */
export type EditorViewName = (typeof EDITOR_VIEWS)[number];

/** Matches a window that shows the panes but is too narrow for three columns. */
export const BELOW_THREE_COLUMNS_QUERY = `(min-width: ${em(PANES_PX)}) and (max-width: ${em(THREE_COLUMNS_PX - 1)})`;

/** Matches a window wide enough for a first visit to give the source the width for the blocks and a code view beside a world that keeps its comfortable width. */
export const TWO_VIEWS_QUERY = `(min-width: ${em(TWO_VIEWS_PX)})`;

/** The arrangement of the workbench, kept between visits. */
export interface Layout {
  /** The side panel's view, or undefined when it is collapsed. */
  readonly side: SideView | undefined;
  readonly sideWidth: number;
  readonly bottomOpen: boolean;
  readonly bottomHeight: number;
  readonly modelView: ModelView;
  readonly sourceWidth: number;
  readonly sourceDock: SourceDock;
  readonly modelTab: ModelTab;
  readonly bottomTab: BottomTab;
  readonly editorView: EditorViewName;
}

/** Changes to the arrangement. */
export interface LayoutActions {
  /** Opens a side view, or collapses the panel when that view is already open, as an activity bar does. */
  readonly toggleSide: (view: SideView) => void;
  /** Opens a side view, leaving it open when it already is. */
  readonly showSide: (view: SideView) => void;
  /** Opens or collapses the side panel, reopening the view it last showed. */
  readonly toggleSidePanel: () => void;
  readonly setSideWidth: (width: number) => void;
  readonly toggleBottom: () => void;
  readonly setBottomHeight: (height: number) => void;
  readonly setModelView: (view: ModelView) => void;
  readonly setSourceWidth: (width: number) => void;
  /** Docks the source and shows it there. */
  readonly setSourceDock: (dock: SourceDock) => void;
  /** Shows the source wherever it is docked, or hides it. */
  readonly toggleSource: () => void;
  /** Opens the model view of the side panel at a tab. */
  readonly showModelTab: (tab: ModelTab) => void;
  /** Opens the bottom panel at a tab. */
  readonly showBottomTab: (tab: BottomTab) => void;
  /** Shows the program in a view, revealing the source. */
  readonly setEditorView: (view: EditorViewName) => void;
  /** Restores every size and view to where a first visit opens them. */
  readonly reset: () => void;
}

const LayoutContext = createContext<(Layout & LayoutActions) | undefined>(undefined);

/** The key each part of the layout is stored under. */
const KEYS = {
  bottomHeight: "motes-layout-bottom-height",
  bottomOpen: "motes-layout-bottom-open",
  lastSide: "motes-layout-last-side",
  modelView: "motes-layout-model-view",
  side: "motes-layout-side",
  sideWidth: "motes-layout-side-width",
  sourceWidth: "motes-layout-source-width",
  sourceDock: "motes-layout-source-dock",
  modelTab: "motes-layout-model-tab",
  bottomTab: "motes-layout-bottom-tab",
  editorView: "motes-layout-editor-view",
} as const;

/** The value stored for a collapsed side panel, since local storage holds no undefined. */
const COLLAPSED = "collapsed";

function isSideView(value: string): value is SideView {
  return SIDE_VIEWS.some((view) => view === value);
}

/**
 * Whether a stored text is one of a list's values.
 * @param values - The values.
 * @param value - The stored text.
 * @returns Whether it is one.
 */
function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return values.some((each) => each === value);
}

function isModelView(value: string): value is ModelView {
  return isOneOf(MODEL_VIEWS, value);
}

/**
 * A choice kept in local storage, read back as one of its values; with none, or an edited or stale entry, it takes the fallback, which may change with the window while no choice is kept.
 * @param key - The storage key.
 * @param values - The values it may take.
 * @param fallback - The value while no choice is kept.
 * @returns The value, its setter, a function that forgets the choice, and whether a choice is kept.
 */
function useStoredChoice<T extends string>(
  key: string,
  values: readonly T[],
  fallback: T,
): [T, (value: T) => void, () => void, boolean] {
  const [stored, setStored, forget] = useLocalStorage({
    defaultValue: "",
    getInitialValueInEffect: false,
    key,
  });

  const chosen = isOneOf(values, stored);

  return [chosen ? stored : fallback, setStored, forget, chosen];
}

/** Where a pane opens, in pixels, and how small and large it may be made. */
interface SizeBounds {
  readonly initial: number;
  readonly min: number;
  readonly max: number;
}

/**
 * Keeps a number in local storage within bounds, so an edited or stale entry never opens a pane outside them; with none kept it takes the fallback.
 * @param key - The storage key.
 * @param bounds - The limits.
 * @param fallback - The value while none is kept, which may change with the window.
 * @returns The value, its setter, and a function that forgets it.
 */
function useStoredSize(
  key: string,
  bounds: SizeBounds,
  fallback: number,
): [number, (value: number) => void, () => void] {
  const [value, setValue, forget] = useLocalStorage<number | undefined>({
    defaultValue: undefined,
    deserialize: (text) => {
      const parsed = Number(text);

      return text === undefined || !Number.isFinite(parsed) ? undefined : parsed;
    },
    getInitialValueInEffect: false,
    key,
    serialize: String,
  });

  return [Math.min(bounds.max, Math.max(bounds.min, value ?? fallback)), setValue, forget];
}

/**
 * Calls back whenever the window is resized.
 * @param listener - The callback.
 * @returns A function that stops the calls.
 */
function subscribeToResize(listener: () => void): () => void {
  window.addEventListener("resize", listener);

  return () => {
    window.removeEventListener("resize", listener);
  };
}

/**
 * The window's height, read as it is at the time of the call, so a first render already has it.
 * @returns The height in CSS pixels.
 */
function readWindowHeight(): number {
  return window.innerHeight;
}

/** The properties of the layout provider. */
interface LayoutProviderProps {
  /** The workbench. */
  readonly children: ReactNode;
}

/**
 * Provides the workbench's arrangement, kept in local storage so it reopens as it was left.
 * @param props - The workbench, as children.
 * @returns The provider.
 */
export function LayoutProvider(props: LayoutProviderProps): ReactElement {
  const [storedSide, setStoredSide] = useLocalStorage({
    defaultValue: "models",
    getInitialValueInEffect: false,
    key: KEYS.side,
  });
  const [lastSide, setLastSide] = useLocalStorage({
    defaultValue: "models",
    getInitialValueInEffect: false,
    key: KEYS.lastSide,
  });
  const [storedBottomOpen, setBottomOpen, forgetBottomOpen] = useLocalStorage<boolean | undefined>({
    defaultValue: undefined,
    getInitialValueInEffect: false,
    key: KEYS.bottomOpen,
  });
  const belowThreeColumns = useMediaQuery(BELOW_THREE_COLUMNS_QUERY, false, {
    getInitialValueInEffect: false,
  });
  const roomForTwoViews = useMediaQuery(TWO_VIEWS_QUERY, false, { getInitialValueInEffect: false });
  const [sourceDock, setStoredDock, forgetDock, dockChosen] = useStoredChoice(
    KEYS.sourceDock,
    SOURCE_DOCKS,
    belowThreeColumns ? "bottom" : "right",
  );
  const { model } = useWorkbenchStatus();
  const windowHeight = useSyncExternalStore(subscribeToResize, readWindowHeight);
  // A visitor who has not chosen where the source docks, opening a model in a window too narrow for three columns, finds the source open below the stage, the full width of the stage, at a share of the main area's height that leaves the larger part to the world.
  const sourceBelowFirst = belowThreeColumns && !dockChosen && model !== undefined;
  const [storedModelView, setModelView] = useLocalStorage({
    defaultValue: "split",
    getInitialValueInEffect: false,
    key: KEYS.modelView,
  });
  const bottomOpen = storedBottomOpen ?? sourceBelowFirst;
  // In a window too narrow for three columns the side panel first opens at its least width, leaving the source below the stage room for its first blocks.
  const [sideWidth, setSideWidth, forgetSideWidth] = useStoredSize(
    KEYS.sideWidth,
    SIDE_WIDTH,
    belowThreeColumns ? SIDE_WIDTH.min : SIDE_WIDTH.initial,
  );
  const [bottomHeight, setBottomHeight, forgetBottomHeight] = useStoredSize(
    KEYS.bottomHeight,
    BOTTOM_HEIGHT,
    sourceBelowFirst
      ? Math.round((windowHeight - HEADER_HEIGHT - STATUS_HEIGHT) * SOURCE_BELOW_SHARE)
      : BOTTOM_HEIGHT.initial,
  );
  // The source opens wide enough for two views where the window leaves the world its comfortable width, and at the width of one view otherwise.
  const [sourceWidth, setSourceWidth, forgetSourceWidth] = useStoredSize(
    KEYS.sourceWidth,
    SOURCE_WIDTH,
    roomForTwoViews ? SOURCE_TWO_VIEWS_PX : SOURCE_WIDTH.initial,
  );
  const [modelTab, setModelTab] = useStoredChoice(KEYS.modelTab, MODEL_TABS, "parameters");
  const [bottomTab, setBottomTab, forgetBottomTab] = useStoredChoice(
    KEYS.bottomTab,
    BOTTOM_TABS,
    sourceBelowFirst ? "source" : "plots",
  );
  const [editorView, setStoredEditorView] = useStoredChoice(
    KEYS.editorView,
    EDITOR_VIEWS,
    "blocks",
  );

  const side = isSideView(storedSide) ? storedSide : undefined;
  const modelView = isModelView(storedModelView) ? storedModelView : "split";
  const value = useMemo((): Layout & LayoutActions => {
    const showSide = (view: SideView): void => {
      setLastSide(view);
      setStoredSide(view);
    };
    const showBottomTab = (tab: BottomTab): void => {
      setBottomTab(tab);
      setBottomOpen(true);
    };
    // Shows the source in a dock: beside the world, as the bottom panel's tab, or as the main area's tab.
    const reveal = (dock: SourceDock): void => {
      if (dock === "bottom") {
        showBottomTab("source");
      } else {
        setModelView(dock === "right" ? "split" : "source");
      }
    };
    const sourceShown =
      sourceDock === "bottom" ? bottomOpen && bottomTab === "source" : modelView !== "stage";

    return {
      bottomHeight,
      bottomOpen,
      bottomTab,
      editorView,
      modelTab,
      modelView,
      reset: () => {
        setStoredSide("models");
        setLastSide("models");
        // The dock, the bottom panel and the side panel's width go back to a first visit's, which depend on the window's width.
        forgetBottomOpen();
        forgetBottomHeight();
        forgetBottomTab();
        forgetDock();
        forgetSideWidth();
        setModelView("split");
        forgetSourceWidth();
        setModelTab("parameters");
        setStoredEditorView("blocks");
      },
      setBottomHeight,
      setEditorView: (view) => {
        setStoredEditorView(view);
        if (!sourceShown) {
          reveal(sourceDock);
        }
      },
      setModelView,
      setSideWidth,
      setSourceDock: (dock) => {
        setStoredDock(dock);
        // The source needs more room than the events; docking it below grows a short panel to the least height the editor works in.
        if (dock === "bottom" && bottomHeight < BOTTOM_SOURCE_HEIGHT) {
          setBottomHeight(BOTTOM_SOURCE_HEIGHT);
        }
        reveal(dock);
      },
      setSourceWidth,
      showBottomTab,
      showModelTab: (tab) => {
        setModelTab(tab);
        showSide("model");
      },
      showSide,
      side,
      sideWidth,
      sourceDock,
      sourceWidth,
      toggleBottom: () => {
        setBottomOpen(!bottomOpen);
      },
      toggleSide: (view) => {
        setLastSide(view);
        setStoredSide(side === view ? COLLAPSED : view);
      },
      toggleSidePanel: () => {
        setStoredSide(side === undefined ? lastSide : COLLAPSED);
      },
      toggleSource: () => {
        if (!sourceShown) {
          reveal(sourceDock);
        } else if (sourceDock === "bottom") {
          setBottomOpen(false);
        } else {
          setModelView("stage");
        }
      },
    };
  }, [
    bottomHeight,
    bottomOpen,
    bottomTab,
    editorView,
    forgetBottomHeight,
    forgetBottomOpen,
    forgetBottomTab,
    forgetDock,
    forgetSideWidth,
    forgetSourceWidth,
    lastSide,
    modelTab,
    modelView,
    setBottomHeight,
    setBottomOpen,
    setBottomTab,
    setLastSide,
    setModelTab,
    setModelView,
    setSideWidth,
    setSourceWidth,
    setStoredDock,
    setStoredEditorView,
    setStoredSide,
    side,
    sideWidth,
    sourceDock,
    sourceWidth,
  ]);

  return <LayoutContext value={value}>{props.children}</LayoutContext>;
}

/**
 * The workbench's arrangement and the changes to it.
 * @returns The layout.
 * @throws Error outside a {@link LayoutProvider}.
 */
export function useLayout(): Layout & LayoutActions {
  const layout = useContext(LayoutContext);
  if (layout === undefined) {
    throw new Error("useLayout is used outside a LayoutProvider");
  }

  return layout;
}
