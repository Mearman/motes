import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLACEMENT,
  DOCKS,
  EMPTY,
  PANELS,
  layoutReducer,
  loadStored,
  resolveLayout,
  serialise,
} from "../src/workbench/dock-layout.ts";
import type { Action, Env, Stored } from "../src/workbench/dock-layout.ts";
import {
  BOTTOM_HEIGHT,
  SIDE_WIDTH,
  SOURCE_THREE_VIEWS_PX,
  SOURCE_TWO_VIEWS_PX,
  SOURCE_WIDTH,
} from "../src/workbench/sizes.ts";

/** A window wide enough for three columns, with a model open. */
const WIDE: Env = {
  firstSourceWidth: SOURCE_TWO_VIEWS_PX,
  modelOpen: true,
  narrowSide: false,
  sourceBelow: false,
  windowHeight: 900,
};
/** A window that has three columns only with the side panel at its least width. */
const MIDDLE: Env = { ...WIDE, firstSourceWidth: SOURCE_WIDTH.initial, narrowSide: true };
/** A window that shows the panes but is too narrow for the source beside the stage. */
const SMALL: Env = { ...MIDDLE, sourceBelow: true };

/** Applies actions to a layout in order. */
function apply(actions: readonly Action[], from: Stored = EMPTY): Stored {
  return actions.reduce(layoutReducer, from);
}

describe("the dock layout's defaults", () => {
  it("opens as a first visit does: parameters, layers and inspector left, plots and run table below, the source on the right", () => {
    const layout = resolveLayout(EMPTY, WIDE);
    expect(layout.placement).toEqual(DEFAULT_PLACEMENT);
    expect(layout.panels).toEqual({
      bottom: ["plots", "table"],
      left: ["parameters", "layers", "inspector"],
      main: [],
      right: ["source"],
    });
    expect(layout).toMatchObject({
      active: { bottom: "plots", left: "parameters", main: "world", right: "source" },
      bottomOpen: false,
      rightOpen: true,
      side: "model",
    });
    expect([...layout.shown]).toEqual(["parameters", "source"]);
  });

  it("opens the side panel at the models until a model is open, and at its parameters once one is, as a reset of the layout leaves it", () => {
    expect(resolveLayout(EMPTY, { ...WIDE, modelOpen: false })).toMatchObject({
      lastSide: "models",
      side: "models",
    });
    expect(resolveLayout(apply([{ type: "reset" }]), WIDE)).toMatchObject({
      lastSide: "model",
      side: "model",
    });
    expect(resolveLayout(apply([{ side: "models", type: "side" }]), WIDE).side).toBe("models");
  });

  it("keeps the source beside the stage, and the side panel at its least width, in a window with just the width for the three", () => {
    expect(resolveLayout(EMPTY, MIDDLE)).toMatchObject({
      bottomOpen: false,
      placement: { source: "right" },
      rightWidth: SOURCE_WIDTH.initial,
      sideWidth: SIDE_WIDTH.min,
    });
  });

  it("docks the source below the stage, open, in a window too narrow for it beside, until the user chooses a dock", () => {
    const first = resolveLayout(EMPTY, SMALL);
    expect(first.placement.source).toBe("bottom");
    expect(first).toMatchObject({ active: { bottom: "source" }, bottomOpen: true });
    expect(first.sideWidth).toBe(SIDE_WIDTH.min);
    const chosen = resolveLayout(apply([{ dock: "right", panel: "source", type: "place" }]), SMALL);
    expect(chosen.placement.source).toBe("right");
    expect(chosen.bottomOpen).toBe(false);
  });

  it("gives the source on the right the first width the window has room for, and keeps a width the user chose", () => {
    expect(
      resolveLayout(EMPTY, { ...WIDE, firstSourceWidth: SOURCE_THREE_VIEWS_PX }).rightWidth,
    ).toBe(SOURCE_THREE_VIEWS_PX);
    expect(
      resolveLayout(
        { sizes: { right: SOURCE_TWO_VIEWS_PX }, version: 1 },
        { ...WIDE, firstSourceWidth: SOURCE_THREE_VIEWS_PX },
      ).rightWidth,
    ).toBe(SOURCE_TWO_VIEWS_PX);
    // The side panel's width where the source docks elsewhere.
    expect(
      resolveLayout(
        { placement: { source: "bottom" }, version: 1 },
        { ...WIDE, firstSourceWidth: SOURCE_THREE_VIEWS_PX },
      ).rightWidth,
    ).toBe(SIDE_WIDTH.initial);
  });

  it("keeps every size within its bounds, whatever is stored", () => {
    const layout = resolveLayout(
      { sizes: { bottom: 1e9, left: -5, right: 1e9 }, version: 1 },
      WIDE,
    );
    expect(layout).toMatchObject({
      bottomHeight: BOTTOM_HEIGHT.max,
      rightWidth: SOURCE_WIDTH.max,
      sideWidth: SIDE_WIDTH.min,
    });
  });
});

describe("moving a panel", () => {
  it("shows a panel moved to each dock in that dock, opening it", () => {
    const toBottom = resolveLayout(
      apply([{ dock: "bottom", panel: "parameters", type: "place" }]),
      WIDE,
    );
    expect(toBottom).toMatchObject({ active: { bottom: "parameters" }, bottomOpen: true });
    expect(toBottom.panels.bottom).toEqual(["parameters", "plots", "table"]);
    expect(toBottom.panels.left).toEqual(["layers", "inspector"]);
    expect(toBottom.shown.has("parameters")).toBe(true);

    const toRight = resolveLayout(
      apply([
        { type: "open", dock: "right", open: false },
        { dock: "right", panel: "plots", type: "place" },
      ]),
      WIDE,
    );
    expect(toRight).toMatchObject({ active: { right: "plots" }, rightOpen: true });
    expect(toRight.panels.right).toEqual(["plots", "source"]);

    const toLeft = resolveLayout(apply([{ dock: "left", panel: "source", type: "place" }]), WIDE);
    expect(toLeft).toMatchObject({ active: { left: "source" }, side: "model" });
    expect(toLeft.panels.right).toEqual([]);

    const toMain = resolveLayout(apply([{ dock: "main", panel: "layers", type: "place" }]), WIDE);
    expect(toMain).toMatchObject({ active: { main: "layers" } });
    expect(toMain.shown.has("layers")).toBe(true);
  });

  it("leaves every panel in exactly one dock, whichever panel goes to whichever dock", () => {
    for (const panel of PANELS) {
      for (const dock of DOCKS) {
        const layout = resolveLayout(apply([{ dock, panel, type: "place" }]), WIDE);
        const holding = DOCKS.filter((each) => layout.panels[each].includes(panel));
        expect(holding).toEqual([dock]);
        expect(DOCKS.flatMap((each) => layout.panels[each]).toSorted()).toEqual(
          [...PANELS].toSorted(),
        );
      }
    }
  });

  it("falls back to the dock's first tab when the shown panel has gone from it", () => {
    const layout = resolveLayout(
      apply([
        { dock: "left", tab: "inspector", type: "tab" },
        { dock: "right", panel: "inspector", type: "place" },
      ]),
      WIDE,
    );
    expect(layout.active.left).toBe("parameters");
    expect(layout.active.right).toBe("inspector");
  });

  it("hides a dock without moving what it holds", () => {
    const placed = apply([{ dock: "bottom", panel: "layers", type: "place" }]);
    expect(
      resolveLayout(layoutReducer(placed, { dock: "bottom", type: "close" }), WIDE),
    ).toMatchObject({
      bottomOpen: false,
    });
    expect(
      resolveLayout(layoutReducer(placed, { dock: "left", type: "close" }), WIDE).side,
    ).toBeUndefined();
    const main = apply([{ dock: "main", panel: "table", type: "place" }]);
    expect(resolveLayout(layoutReducer(main, { dock: "main", type: "close" }), WIDE)).toMatchObject(
      {
        active: { main: "world" },
        placement: { table: "main" },
      },
    );
  });

  it("goes back to the defaults on reset", () => {
    const moved = apply([
      { dock: "bottom", panel: "source", type: "place" },
      { dock: "left", size: 300, type: "size" },
    ]);
    expect(layoutReducer(moved, { type: "reset" })).toEqual(EMPTY);
  });

  it("fails loudly on an action or a tab that is not one", () => {
    // Deliberately not an action: a bug in a caller must throw, not be absorbed.
    const bogus = JSON.parse('{"type":"nonsense"}') as Action;
    expect(() => layoutReducer(EMPTY, bogus)).toThrow(/Unknown layout action/u);
    expect(() => layoutReducer(EMPTY, { dock: "left", tab: "bogus", type: "tab" })).toThrow();
  });
});

describe("the persisted layout", () => {
  it("reads back what it wrote", () => {
    const stored = apply([
      { dock: "bottom", panel: "parameters", type: "place" },
      { dock: "right", size: 420, type: "size" },
      { side: undefined, type: "side" },
    ]);
    expect(loadStored(serialise(stored))).toEqual({ problem: undefined, stored });
  });

  it("is the defaults, with nothing to report, when nothing is stored", () => {
    expect(loadStored(null)).toEqual({ problem: undefined, stored: EMPTY });
  });

  it.each([
    ["text that is not JSON", "{"],
    ["JSON that is not an object", "[1,2]"],
    ["another version", '{"version":2}'],
    ["an unknown panel", '{"version":1,"placement":{"plasma":"left"}}'],
    ["an unknown dock", '{"version":1,"placement":{"source":"top"}}'],
    ["an unknown key", '{"version":1,"zoom":3}'],
    ["a size that is not a number", '{"version":1,"sizes":{"left":"wide"}}'],
    ["a tab that is none", '{"version":1,"active":{"left":"plasma"}}'],
    ["a view of the side panel that is none", '{"version":1,"side":"elsewhere"}'],
  ])("discards %s for the defaults and says why", (_name, text) => {
    const loaded = loadStored(text);
    expect(loaded.stored).toBe(EMPTY);
    expect(loaded.problem).toMatch(/saved layout/u);
  });
});
