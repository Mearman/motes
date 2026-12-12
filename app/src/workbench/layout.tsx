import { useLocalStorage } from "@mantine/hooks";
import { createContext, useContext, useMemo } from "react";
import type { ReactElement, ReactNode } from "react";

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

/** The side panel's width in pixels: where it opens, and how narrow and wide it may be dragged. */
export const SIDE_WIDTH = { initial: 288, max: 560, min: 208 } as const;
/** The bottom panel's height in pixels. */
export const BOTTOM_HEIGHT = { initial: 220, max: 640, min: 96 } as const;
/** The least height of the bottom panel with the source docked in it, in pixels: the editor's bar and a workable view of the program. */
export const BOTTOM_SOURCE_HEIGHT = 360;
/** The source pane's width in pixels beside the stage. */
export const SOURCE_WIDTH = { initial: 560, max: 1400, min: 280 } as const;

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
 * A choice kept in local storage, read back as one of its values: an edited or stale entry opens at the first visit's value.
 * @param key - The storage key.
 * @param values - The values it may take.
 * @param initial - Where a first visit opens.
 * @returns The value and its setter.
 */
function useStoredChoice<T extends string>(
  key: string,
  values: readonly T[],
  initial: T,
): [T, (value: T) => void] {
  const [stored, setStored] = useLocalStorage({
    defaultValue: initial,
    getInitialValueInEffect: false,
    key,
  });

  return [isOneOf(values, stored) ? stored : initial, setStored];
}

/** Where a pane opens, in pixels, and how small and large it may be made. */
interface SizeBounds {
  readonly initial: number;
  readonly min: number;
  readonly max: number;
}

/**
 * Keeps a number in local storage within bounds, so an edited or stale entry never opens a pane outside them.
 * @param key - The storage key.
 * @param bounds - The initial value and the limits.
 * @returns The value and its setter.
 */
function useStoredSize(key: string, bounds: SizeBounds): [number, (value: number) => void] {
  const [value, setValue] = useLocalStorage({
    defaultValue: bounds.initial,
    deserialize: (text) => {
      const parsed = Number(text);

      return Number.isFinite(parsed) ? parsed : bounds.initial;
    },
    getInitialValueInEffect: false,
    key,
    serialize: String,
  });

  return [Math.min(bounds.max, Math.max(bounds.min, value)), setValue];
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
  const [bottomOpen, setBottomOpen] = useLocalStorage({
    defaultValue: false,
    getInitialValueInEffect: false,
    key: KEYS.bottomOpen,
  });
  const [storedModelView, setModelView] = useLocalStorage({
    defaultValue: "split",
    getInitialValueInEffect: false,
    key: KEYS.modelView,
  });
  const [sideWidth, setSideWidth] = useStoredSize(KEYS.sideWidth, SIDE_WIDTH);
  const [bottomHeight, setBottomHeight] = useStoredSize(KEYS.bottomHeight, BOTTOM_HEIGHT);
  const [sourceWidth, setSourceWidth] = useStoredSize(KEYS.sourceWidth, SOURCE_WIDTH);
  const [sourceDock, setStoredDock] = useStoredChoice(KEYS.sourceDock, SOURCE_DOCKS, "right");
  const [modelTab, setModelTab] = useStoredChoice(KEYS.modelTab, MODEL_TABS, "parameters");
  const [bottomTab, setBottomTab] = useStoredChoice(KEYS.bottomTab, BOTTOM_TABS, "plots");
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
        setBottomOpen(false);
        setModelView("split");
        setSideWidth(SIDE_WIDTH.initial);
        setBottomHeight(BOTTOM_HEIGHT.initial);
        setSourceWidth(SOURCE_WIDTH.initial);
        setStoredDock("right");
        setModelTab("parameters");
        setBottomTab("plots");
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
