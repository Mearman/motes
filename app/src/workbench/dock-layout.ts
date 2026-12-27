import { z } from "zod";
import {
  BOTTOM_HEIGHT,
  HEADER_HEIGHT,
  SIDE_WIDTH,
  SOURCE_BELOW_SHARE,
  SOURCE_WIDTH,
  STATUS_HEIGHT,
} from "./sizes.ts";

/** The views of the side panel, each opened from the activity bar; `model` holds the panels docked on the left, and shows only while a model is open. */
export const SIDE_VIEWS = ["models", "model", "experiments", "settings", "help"] as const;
/** A view of the side panel. */
export type SideView = (typeof SIDE_VIEWS)[number];

/** The places a panel docks: the left (the side panel's model view), the right of the world, the bottom panel, and the main area as a tab beside the world. */
export const DOCKS = ["left", "right", "bottom", "main"] as const;
/** A place a panel docks. */
export type Dock = (typeof DOCKS)[number];

/** The panels of an open model, each of which docks in any dock, in the order a dock lists its tabs. */
export const PANELS = ["parameters", "layers", "inspector", "plots", "table", "source"] as const;
/** A panel of an open model. */
export type Panel = (typeof PANELS)[number];

/** The workbench's own events tab, which lives in the bottom dock beside the panels docked there and does not move. */
export const EVENTS_TAB = "events";
/** The world's tab in the main dock, ahead of the panels docked there. */
export const WORLD_TAB = "world";

/** Every tab a dock can show: a panel, the events in the bottom dock, or the world in the main dock. */
const TABS = [...PANELS, EVENTS_TAB, WORLD_TAB] as const;

/** Where each panel docks until the user moves it. */
export const DEFAULT_PLACEMENT: Readonly<Record<Panel, Dock>> = {
  inspector: "left",
  layers: "left",
  parameters: "left",
  plots: "bottom",
  source: "right",
  table: "bottom",
};

/** The value stored for a collapsed side panel, since JSON holds no undefined. */
const COLLAPSED = "collapsed";

/** The persisted form of the layout: only what the user chose, so everything else follows the window's first-visit defaults. The version changes with the shape, and a stored layout of another version is discarded. */
export const storedSchema = z
  .strictObject({
    active: z
      .strictObject({
        bottom: z.enum(TABS),
        left: z.enum(TABS),
        main: z.enum(TABS),
        right: z.enum(TABS),
      })
      .partial(),
    bottomOpen: z.boolean(),
    lastSide: z.enum(SIDE_VIEWS),
    placement: z.partialRecord(z.enum(PANELS), z.enum(DOCKS)),
    rightOpen: z.boolean(),
    side: z.enum([...SIDE_VIEWS, COLLAPSED]),
    sizes: z
      .strictObject({
        bottom: z.number(),
        left: z.number(),
        right: z.number(),
      })
      .partial(),
  })
  .partial()
  .extend({ version: z.literal(1) });

/** The layout as the user left it. */
export type Stored = Readonly<
  Partial<Omit<z.infer<typeof storedSchema>, "version">> & { version: 1 }
>;

/** Nothing chosen: every part follows its default. */
export const EMPTY: Stored = { version: 1 };

/** The key the layout is stored under in local storage. */
export const STORAGE_KEY = "motes-layout";

/** What reading a stored layout gave. */
export interface Loaded {
  readonly stored: Stored;
  /** Why the stored text was discarded, or undefined when it was absent or read. */
  readonly problem: string | undefined;
}

/**
 * Reads a stored layout; a text that is not one, such as an edited, truncated or older entry, is discarded in favour of the defaults, and says why so the caller can report it.
 * @param text - What local storage holds under the key, or null when nothing.
 * @returns The layout and the reason it was discarded, if it was.
 */
export function loadStored(text: string | null): Loaded {
  if (text === null) {
    return { problem: undefined, stored: EMPTY };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return {
      problem: `The saved layout is not JSON (${error instanceof Error ? error.message : String(error)}).`,
      stored: EMPTY,
    };
  }
  const parsed = storedSchema.safeParse(json);
  if (!parsed.success) {
    return {
      problem: `The saved layout is not valid: ${z.prettifyError(parsed.error)}`,
      stored: EMPTY,
    };
  }

  return { problem: undefined, stored: parsed.data };
}

/**
 * The text that stores a layout.
 * @param stored - The layout.
 * @returns The text.
 */
export function serialise(stored: Stored): string {
  return JSON.stringify(stored);
}

/** A change to the stored layout. Every action carries what it needs resolved, so the reducer depends on nothing but its state. */
export type Action =
  | { readonly type: "place"; readonly panel: Panel; readonly dock: Dock }
  | { readonly type: "tab"; readonly dock: Dock; readonly tab: string }
  | { readonly type: "open"; readonly dock: "bottom" | "right"; readonly open: boolean }
  | { readonly type: "close"; readonly dock: Dock }
  | { readonly type: "size"; readonly dock: "bottom" | "left" | "right"; readonly size: number }
  | { readonly type: "side"; readonly side: SideView | undefined }
  | { readonly type: "undo"; readonly before: Stored; readonly after: Stored }
  | { readonly type: "reset" };

/**
 * Shows a tab in a dock and opens the dock.
 * @param state - The layout.
 * @param dock - The dock.
 * @param tab - The tab to show.
 * @returns The layout with the tab shown.
 * @throws Error when the tab is not one a dock holds.
 */
function reveal(state: Stored, dock: Dock, tab: string): Stored {
  const active = z.enum(TABS).parse(tab);
  const next: Stored = { ...state, active: { ...state.active, [dock]: active } };
  if (dock === "bottom") {
    return { ...next, bottomOpen: true };
  }
  if (dock === "right") {
    return { ...next, rightOpen: true };
  }
  if (dock === "left") {
    return { ...next, lastSide: "model", side: "model" };
  }

  return next;
}

/**
 * Hides a dock: the right and bottom close, the left collapses the side panel, and the main area goes back to the world.
 * @param state - The layout.
 * @param dock - The dock.
 * @returns The layout with the dock hidden.
 */
function hide(state: Stored, dock: Dock): Stored {
  if (dock === "bottom") {
    return { ...state, bottomOpen: false };
  }
  if (dock === "right") {
    return { ...state, rightOpen: false };
  }
  if (dock === "left") {
    return { ...state, side: COLLAPSED };
  }

  return { ...state, active: { ...state.active, main: WORLD_TAB } };
}

/** Whether a value is an object of the stored layout, whose keys change one by one. */
function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/**
 * A value with a change to it taken back: what the change set goes back to what it was, at whatever depth, and what was set again since, or was never part of the change, stays as it is now.
 * @param now - The value now.
 * @param before - The value before the change.
 * @param after - The value the change left.
 * @returns The value without the change.
 */
function takenBack(now: unknown, before: unknown, after: unknown): unknown {
  if (isObject(now) && isObject(after)) {
    const was = isObject(before) ? before : {};

    return Object.fromEntries(
      [...new Set([...Object.keys(now), ...Object.keys(was)])].flatMap((key) => {
        const value = takenBack(now[key], was[key], after[key]);

        return value === undefined ? [] : [[key, value]];
      }),
    );
  }

  return now === after ? before : now;
}

/**
 * The one reducer of the stored layout.
 * @param state - The layout.
 * @param action - The change.
 * @returns The layout after it.
 * @throws Error for an action it does not know, which is a bug in the caller.
 */
export function layoutReducer(state: Stored, action: Action): Stored {
  switch (action.type) {
    case "place":
      return reveal(
        { ...state, placement: { ...state.placement, [action.panel]: action.dock } },
        action.dock,
        action.panel,
      );
    case "tab":
      return reveal(state, action.dock, action.tab);
    case "open":
      return action.dock === "bottom"
        ? { ...state, bottomOpen: action.open }
        : { ...state, rightOpen: action.open };
    case "close":
      return hide(state, action.dock);
    case "size":
      return { ...state, sizes: { ...state.sizes, [action.dock]: action.size } };
    case "side":
      return action.side === undefined
        ? { ...state, side: COLLAPSED }
        : { ...state, lastSide: action.side, side: action.side };
    case "undo":
      return storedSchema.parse(takenBack(state, action.before, action.after));
    case "reset":
      return EMPTY;
    default:
      throw new Error(`Unknown layout action ${JSON.stringify(action satisfies never)}`);
  }
}

/** What the window decides about a first visit's defaults. */
export interface Env {
  /** Whether the window shows the panes but is too narrow for three columns with the side panel as wide as it first opens in a wider one. */
  readonly narrowSide: boolean;
  /** Whether the window shows the panes but is too narrow for the source beside the stage, whatever the side panel gives up. */
  readonly sourceBelow: boolean;
  /** The width a first visit gives the source docked on the right, in pixels: room for as many of the program's views side by side as the window has beside a comfortable world. */
  readonly firstSourceWidth: number;
  /** The window's height in pixels. */
  readonly windowHeight: number;
  /** Whether a model is open. */
  readonly modelOpen: boolean;
}

/** The arrangement of the workbench, resolved from the user's choices and the window's defaults. */
export interface Layout {
  /** The dock of each panel. */
  readonly placement: Readonly<Record<Panel, Dock>>;
  /** The panels of each dock, in tab order. */
  readonly panels: Readonly<Record<Dock, readonly Panel[]>>;
  /** The tab each dock shows: a panel of the dock, the events in the bottom dock, the world in the main dock; the left and right docks show none while empty. */
  readonly active: {
    readonly left: Panel | undefined;
    readonly right: Panel | undefined;
    readonly bottom: Panel | typeof EVENTS_TAB;
    readonly main: Panel | typeof WORLD_TAB;
  };
  /** The panels on screen: those whose dock is open and shows them. */
  readonly shown: ReadonlySet<Panel>;
  /** The side panel's view, or undefined when it is collapsed. */
  readonly side: SideView | undefined;
  /** The view the side panel reopens at. */
  readonly lastSide: SideView;
  readonly rightOpen: boolean;
  readonly bottomOpen: boolean;
  /** The width of the left dock, in pixels. */
  readonly sideWidth: number;
  /** The width of the right dock, in pixels. */
  readonly rightWidth: number;
  /** The height of the bottom dock, in pixels. */
  readonly bottomHeight: number;
}

function clamp(value: number, bounds: { readonly min: number; readonly max: number }): number {
  return Math.min(bounds.max, Math.max(bounds.min, value));
}

/**
 * The tab a dock shows: the one chosen while the dock still holds it, else its first.
 * @param chosen - The stored tab.
 * @param offered - The tabs the dock holds, in order.
 * @returns The tab, or undefined when the dock holds none.
 */
function shownTab<T extends string>(
  chosen: string | undefined,
  offered: readonly T[],
): T | undefined {
  return offered.find((tab) => tab === chosen) ?? offered[0];
}

/**
 * The width a first visit gives the right dock: the source's, where it docks there, else the side panel's.
 * @param source - Where the source docks.
 * @param env - What the window says.
 * @returns The width in pixels.
 */
function firstRightWidth(source: Dock, env: Env): number {
  if (source !== "right") {
    return SIDE_WIDTH.initial;
  }

  return env.firstSourceWidth;
}

/**
 * Resolves the stored layout against the window: placements, tabs and sizes the user did not choose take their first-visit defaults, and a stored size, tab or dock that no longer fits is brought back within bounds or to the dock's first tab.
 * @param stored - The layout as the user left it.
 * @param env - What the window says about defaults.
 * @returns The layout.
 */
export function resolveLayout(stored: Stored, env: Env): Layout {
  const sourceChosen = stored.placement?.source !== undefined;
  // A visitor who has not chosen where the source docks, in a window too narrow for it beside the stage, finds it below.
  const sourceBelowFirst = env.sourceBelow && !sourceChosen;
  const placement: Record<Panel, Dock> = {
    ...DEFAULT_PLACEMENT,
    ...(sourceBelowFirst ? { source: "bottom" as const } : {}),
    ...stored.placement,
  };
  const panels: Record<Dock, readonly Panel[]> = {
    bottom: PANELS.filter((panel) => placement[panel] === "bottom"),
    left: PANELS.filter((panel) => placement[panel] === "left"),
    main: PANELS.filter((panel) => placement[panel] === "main"),
    right: PANELS.filter((panel) => placement[panel] === "right"),
  };
  const openedBelowFirst = sourceBelowFirst && env.modelOpen;
  const bottomOpen = stored.bottomOpen ?? openedBelowFirst;
  const rightOpen = stored.rightOpen ?? true;
  const active = {
    bottom:
      shownTab(stored.active?.bottom ?? (openedBelowFirst ? "source" : undefined), [
        ...panels.bottom,
        EVENTS_TAB,
      ]) ?? EVENTS_TAB,
    left: shownTab(stored.active?.left, panels.left),
    main: shownTab(stored.active?.main, [WORLD_TAB, ...panels.main]) ?? WORLD_TAB,
    right: shownTab(stored.active?.right, panels.right),
  };
  // With nothing chosen, an open model shows its own panels, which is also where a reset of the layout returns.
  const firstSide: SideView = env.modelOpen ? "model" : "models";
  const side = stored.side === COLLAPSED ? undefined : (stored.side ?? firstSide);
  const shown = new Set(
    PANELS.filter((panel) => {
      const dock = placement[panel];
      if (dock === "left") {
        return side === "model" && active.left === panel;
      }
      if (dock === "right") {
        return rightOpen && active.right === panel;
      }
      if (dock === "bottom") {
        return bottomOpen && active.bottom === panel;
      }

      return active.main === panel;
    }),
  );
  const sizes = stored.sizes ?? {};

  return {
    active,
    bottomHeight: clamp(
      sizes.bottom ??
        (openedBelowFirst
          ? Math.round((env.windowHeight - HEADER_HEIGHT - STATUS_HEIGHT) * SOURCE_BELOW_SHARE)
          : BOTTOM_HEIGHT.initial),
      BOTTOM_HEIGHT,
    ),
    bottomOpen,
    lastSide: stored.lastSide ?? firstSide,
    panels,
    placement,
    rightOpen,
    rightWidth: clamp(sizes.right ?? firstRightWidth(placement.source, env), SOURCE_WIDTH),
    shown,
    side,
    sideWidth: clamp(
      sizes.left ?? (env.narrowSide ? SIDE_WIDTH.min : SIDE_WIDTH.initial),
      SIDE_WIDTH,
    ),
  };
}
