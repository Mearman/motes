import { useLocalStorage } from "@mantine/hooks";
import { createContext, useContext, useMemo } from "react";
import type { ReactElement, ReactNode } from "react";

/** The views of the side panel, each opened from the activity bar. */
export const SIDE_VIEWS = ["models", "experiments", "settings", "help"] as const;
/** A view of the side panel. */
export type SideView = (typeof SIDE_VIEWS)[number];

/** How a model page shares its area between the running model and its source. */
export const MODEL_VIEWS = ["stage", "split", "source"] as const;
/** A way of sharing the model page. */
export type ModelView = (typeof MODEL_VIEWS)[number];

/** The side panel's width in pixels: where it opens, and how narrow and wide it may be dragged. */
export const SIDE_WIDTH = { initial: 288, max: 560, min: 208 } as const;
/** The bottom panel's height in pixels. */
export const BOTTOM_HEIGHT = { initial: 220, max: 640, min: 96 } as const;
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
} as const;

/** The value stored for a collapsed side panel, since local storage holds no undefined. */
const COLLAPSED = "collapsed";

function isSideView(value: string): value is SideView {
  return SIDE_VIEWS.some((view) => view === value);
}

function isModelView(value: string): value is ModelView {
  return MODEL_VIEWS.some((view) => view === value);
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

  const side = isSideView(storedSide) ? storedSide : undefined;
  const modelView = isModelView(storedModelView) ? storedModelView : "split";
  const value = useMemo(
    (): Layout & LayoutActions => ({
      bottomHeight,
      bottomOpen,
      modelView,
      reset: () => {
        setStoredSide("models");
        setLastSide("models");
        setBottomOpen(false);
        setModelView("split");
        setSideWidth(SIDE_WIDTH.initial);
        setBottomHeight(BOTTOM_HEIGHT.initial);
        setSourceWidth(SOURCE_WIDTH.initial);
      },
      setBottomHeight,
      setModelView,
      setSideWidth,
      setSourceWidth,
      showSide: (view) => {
        setLastSide(view);
        setStoredSide(view);
      },
      side,
      sideWidth,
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
    }),
    [
      bottomHeight,
      bottomOpen,
      lastSide,
      modelView,
      setBottomHeight,
      setBottomOpen,
      setLastSide,
      setModelView,
      setSideWidth,
      setSourceWidth,
      setStoredSide,
      side,
      sideWidth,
      sourceWidth,
    ],
  );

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
