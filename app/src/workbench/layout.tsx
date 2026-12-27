import { em } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement, ReactNode } from "react";
import {
  EMPTY,
  STORAGE_KEY,
  layoutReducer,
  loadStored,
  resolveLayout,
  serialise,
} from "./dock-layout.ts";
import type {
  Action,
  Dock,
  EVENTS_TAB,
  Layout,
  Panel,
  SideView,
  Stored,
  WORLD_TAB,
} from "./dock-layout.ts";
import { log } from "./output-log.ts";
import { useWorkbenchStatus } from "./status-store.ts";
import {
  BOTTOM_BLOCKS_HEIGHT,
  PANES_PX,
  SOURCE_BESIDE_PX,
  SOURCE_THREE_VIEWS_PX,
  SOURCE_TWO_VIEWS_PX,
  SOURCE_WIDTH,
  THREE_COLUMNS_PX,
  THREE_VIEWS_PX,
  TWO_VIEWS_PX,
} from "./sizes.ts";

/** The width below which the workbench shows one pane at a time: Mantine's `sm` breakpoint. */
export const NARROW_QUERY = "(max-width: 47.99em)";

/** Matches a window that shows the panes but is too narrow for three columns unless the side panel is at its least width. */
export const NARROW_SIDE_QUERY = `(min-width: ${em(PANES_PX)}) and (max-width: ${em(THREE_COLUMNS_PX - 1)})`;

/** Matches a window that shows the panes but is too narrow for the source beside the stage. */
export const SOURCE_BELOW_QUERY = `(min-width: ${em(PANES_PX)}) and (max-width: ${em(SOURCE_BESIDE_PX - 1)})`;

/** Matches a window wide enough for a first visit to give the source the width for the blocks and a code view beside a world that keeps its comfortable width. */
export const TWO_VIEWS_QUERY = `(min-width: ${em(TWO_VIEWS_PX)})`;

/** Matches a window wide enough for a first visit to give the source the width for the blocks and both code views beside a world that keeps its comfortable width. */
export const THREE_VIEWS_QUERY = `(min-width: ${em(THREE_VIEWS_PX)})`;

/** The tab a dock can show besides the panels docked in it. */
export type DockTab = Panel | typeof EVENTS_TAB | typeof WORLD_TAB;

/** Changes to the arrangement. */
export interface LayoutActions {
  /** Opens a side view, or collapses the panel when that view is already open, as an activity bar does. */
  readonly toggleSide: (view: SideView) => void;
  /** Opens a side view, leaving it open when it already is. */
  readonly showSide: (view: SideView) => void;
  /** Opens or collapses the side panel, reopening the view it last showed. */
  readonly toggleSidePanel: () => void;
  /** Sets the width of the left dock. */
  readonly setSideWidth: (width: number) => void;
  /** Sets the width of the right dock. */
  readonly setRightWidth: (width: number) => void;
  /** Sets the height of the bottom dock. */
  readonly setBottomHeight: (height: number) => void;
  readonly toggleBottom: () => void;
  /** Hides a dock: the right and bottom close, the left collapses the side panel, and the main area shows the world. */
  readonly hide: (dock: Dock) => void;
  /** Moves a panel to a dock and shows it there. */
  readonly place: (panel: Panel, dock: Dock) => void;
  /** Shows a panel where it is docked. */
  readonly show: (panel: Panel) => void;
  /** Shows a panel where it is docked, or hides the dock that shows it. */
  readonly toggle: (panel: Panel) => void;
  /** Shows a tab of a dock: a panel docked there, the events of the bottom dock, or the world of the main area. */
  readonly showTab: (dock: Dock, tab: DockTab) => void;
  /**
   * Makes changes to the arrangement that can be taken back together.
   * @param change - Makes them, through these actions.
   * @returns Takes them back: every part the changes set goes back to what it was, except one set again since.
   */
  readonly undoable: (change: () => void) => () => void;
  /** Restores every size, view and place to where a first visit opens them. */
  readonly reset: () => void;
}

const LayoutContext = createContext<(Layout & LayoutActions) | undefined>(undefined);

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

/**
 * Reads the stored layout from local storage, reporting a discarded one.
 * @returns The layout.
 */
function readStored(): { readonly stored: Stored; readonly problem: string | undefined } {
  return loadStored(window.localStorage.getItem(STORAGE_KEY));
}

/** The properties of the layout provider. */
interface LayoutProviderProps {
  /** The workbench. */
  readonly children: ReactNode;
}

/**
 * Provides the workbench's arrangement, kept in local storage as one validated entry so it reopens as it was left; an entry that is not a valid layout is discarded for the defaults and reported in the events.
 * @param props - The workbench, as children.
 * @returns The provider.
 */
export function LayoutProvider(props: LayoutProviderProps): ReactElement {
  const [loaded] = useState(readStored);
  const [stored, apply] = useReducer(layoutReducer, loaded.stored);
  /** The changes made since an undoable one began, or undefined outside one. */
  const recording = useRef<Action[] | undefined>(undefined);
  const narrowSide = useMediaQuery(NARROW_SIDE_QUERY, false, { getInitialValueInEffect: false });
  const sourceBelow = useMediaQuery(SOURCE_BELOW_QUERY, false, { getInitialValueInEffect: false });
  const roomForTwoViews = useMediaQuery(TWO_VIEWS_QUERY, false, { getInitialValueInEffect: false });
  const roomForThreeViews = useMediaQuery(THREE_VIEWS_QUERY, false, {
    getInitialValueInEffect: false,
  });
  let firstSourceWidth: number = SOURCE_WIDTH.initial;
  if (roomForThreeViews) {
    firstSourceWidth = SOURCE_THREE_VIEWS_PX;
  } else if (roomForTwoViews) {
    firstSourceWidth = SOURCE_TWO_VIEWS_PX;
  }
  const { model } = useWorkbenchStatus();
  const windowHeight = useSyncExternalStore(subscribeToResize, readWindowHeight);
  const modelOpen = model !== undefined;
  const resolved = useMemo(
    () =>
      resolveLayout(stored, { firstSourceWidth, modelOpen, narrowSide, sourceBelow, windowHeight }),
    [firstSourceWidth, modelOpen, narrowSide, sourceBelow, stored, windowHeight],
  );

  useEffect(() => {
    if (loaded.problem !== undefined) {
      log("problem", `${loaded.problem} The layout was reset to its defaults.`);
    }
  }, [loaded]);
  useEffect(() => {
    if (stored === EMPTY) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, serialise(stored));
    }
  }, [stored]);

  const value = useMemo((): Layout & LayoutActions => {
    const dispatch = (action: Action): void => {
      recording.current?.push(action);
      apply(action);
    };
    const place = (panel: Panel, dock: Dock): void => {
      dispatch({ dock, panel, type: "place" });
      // The source needs more room than the events; docking it below grows a short panel to the least height the editor works in.
      if (panel === "source" && dock === "bottom" && resolved.bottomHeight < BOTTOM_BLOCKS_HEIGHT) {
        dispatch({ dock: "bottom", size: BOTTOM_BLOCKS_HEIGHT, type: "size" });
      }
    };
    const show = (panel: Panel): void => {
      place(panel, resolved.placement[panel]);
    };

    return {
      ...resolved,
      hide: (dock) => {
        dispatch({ dock, type: "close" });
      },
      place,
      reset: () => {
        dispatch({ type: "reset" });
      },
      setBottomHeight: (size) => {
        dispatch({ dock: "bottom", size, type: "size" });
      },
      setRightWidth: (size) => {
        dispatch({ dock: "right", size, type: "size" });
      },
      setSideWidth: (size) => {
        dispatch({ dock: "left", size, type: "size" });
      },
      show,
      showSide: (view) => {
        dispatch({ side: view, type: "side" });
      },
      showTab: (dock, tab) => {
        dispatch({ dock, tab, type: "tab" });
      },
      toggle: (panel) => {
        if (resolved.shown.has(panel)) {
          dispatch({ dock: resolved.placement[panel], type: "close" });
        } else {
          show(panel);
        }
      },
      toggleBottom: () => {
        dispatch({ dock: "bottom", open: !resolved.bottomOpen, type: "open" });
      },
      toggleSide: (view) => {
        dispatch({ side: resolved.side === view ? undefined : view, type: "side" });
      },
      toggleSidePanel: () => {
        dispatch({
          side: resolved.side === undefined ? resolved.lastSide : undefined,
          type: "side",
        });
      },
      undoable: (change) => {
        const actions: Action[] = [];
        recording.current = actions;
        try {
          change();
        } finally {
          recording.current = undefined;
        }
        const after = actions.reduce(layoutReducer, stored);

        return () => {
          dispatch({ after, before: stored, type: "undo" });
        };
      },
    };
  }, [resolved, stored]);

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
