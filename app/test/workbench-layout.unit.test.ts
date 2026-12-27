// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filterParameters } from "../src/components/parameter-filter.ts";
import { cellUnder, squareShape } from "../src/model/picture-shape.ts";
import { placementOf } from "../src/model/stage-geometry.ts";
import { DEFAULT_PLACEMENT, STORAGE_KEY, loadStored } from "../src/workbench/dock-layout.ts";
import { LayoutProvider, useLayout } from "../src/workbench/layout.tsx";
import { SIDE_WIDTH, SOURCE_WIDTH } from "../src/workbench/sizes.ts";
import { clearLog, useOutputLog } from "../src/workbench/output-log.ts";
import type { OutputEntry } from "../src/workbench/output-log.ts";
import type { Dock, Layout } from "../src/workbench/dock-layout.ts";
import type { LayoutActions } from "../src/workbench/layout.tsx";
import { Docked, InSlot, Slot } from "../src/workbench/slots.tsx";
import { stubMatchMedia, themed } from "./themed.ts";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  stubMatchMedia();
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe("the stage's geometry", () => {
  const box = { clientHeight: 100, clientLeft: 1, clientTop: 1, clientWidth: 200 };

  it("fits a square picture to the height of a wide box and centres it", () => {
    expect(placementOf(box, { height: 10, width: 10 })).toEqual({
      height: 100,
      left: 51,
      top: 1,
      width: 100,
    });
  });

  it("finds the cell under a point, and none outside the drawn picture", () => {
    const placement = placementOf(box, { height: 10, width: 10 });
    expect(cellUnder({ x: 51, y: 1 }, placement, squareShape({ height: 10, width: 10 }))).toEqual({
      x: 0,
      y: 0,
    });
    expect(
      cellUnder({ x: 150.9, y: 100.9 }, placement, squareShape({ height: 10, width: 10 })),
    ).toEqual({
      x: 9,
      y: 9,
    });
    expect(
      cellUnder({ x: 50, y: 50 }, placement, squareShape({ height: 10, width: 10 })),
    ).toBeUndefined();
    expect(
      cellUnder({ x: 151, y: 50 }, placement, squareShape({ height: 10, width: 10 })),
    ).toBeUndefined();
  });
});

describe("the parameter filter", () => {
  it("keeps the names holding the text in any case, and every name for no text", () => {
    const names = ["density", "Birth rate", "deathRate", "size"];
    expect(filterParameters(names, "RATE")).toEqual(["Birth rate", "deathRate"]);
    expect(filterParameters(names, "  ")).toEqual(names);
    expect(filterParameters(names, "nothing")).toEqual([]);
  });
});

describe("the workbench's slots", () => {
  it("draws a page's content into a slot while it is shown, and nothing once it goes", () => {
    const page = (shown: boolean): ReactElement =>
      createElement(
        "div",
        null,
        shown ? createElement(Slot, { name: "plots" }) : null,
        createElement(InSlot, { children: createElement("p", null, "the plot"), name: "plots" }),
      );
    act(() => {
      root.render(page(true));
    });
    const slot = container.querySelector('[data-slot="plots"]');
    expect(slot?.textContent).toBe("the plot");
    act(() => {
      root.render(page(false));
    });
    // The portal leaves the slot's element too, not only the document, so nothing is drawn into a slot the workbench no longer shows.
    expect(container.textContent).toBe("");
    expect(slot?.textContent).toBe("");
  });

  it("keeps a slot drawn again elsewhere when the element it replaced unmounts afterwards", () => {
    // The window crossing the breakpoint mounts the phone's slot before the dock's goes, and the older one's unmount must not remove the newer one.
    const content = createElement(InSlot, {
      children: createElement("p", null, "the plot"),
      name: "plots",
    });
    act(() => {
      root.render(
        createElement("div", null, createElement(Slot, { key: "dock", name: "plots" }), content),
      );
    });
    act(() => {
      root.render(
        createElement(
          "div",
          null,
          createElement(Slot, { key: "dock", name: "plots" }),
          createElement(Slot, { key: "phone", name: "plots" }),
          content,
        ),
      );
    });
    act(() => {
      root.render(
        createElement("div", null, createElement(Slot, { key: "phone", name: "plots" }), content),
      );
    });
    expect(container.querySelector('[data-slot="plots"]')?.textContent).toBe("the plot");
  });

  it("tells what the pointer is on that it has left when the content moves to another place, and nothing else", () => {
    const page = (place: string): ReactElement =>
      createElement(
        "div",
        null,
        createElement(Slot, { key: place, name: "source" }),
        createElement(Docked, {
          children: [
            createElement("button", { key: "split" }, createElement("span", null, "Split")),
            createElement("button", { key: "run" }, "Run"),
          ],
          key: "content",
          name: "source",
        }),
      );
    act(() => {
      root.render(page("right"));
    });
    const [split, run] = container.querySelectorAll("button");
    const left: string[] = [];
    for (const button of [split, run]) {
      button?.addEventListener("mouseleave", () => {
        left.push(button.textContent);
      });
    }
    split?.querySelector("span")?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    act(() => {
      root.render(page("main"));
    });
    expect(container.querySelector('[data-slot="source"]')?.contains(split ?? null)).toBe(true);
    expect(left).toEqual(["Split"]);
    // The pointer is on nothing the content holds until it enters again, so another move tells no one.
    act(() => {
      root.render(page("right"));
    });
    expect(left).toEqual(["Split"]);
  });
});

/** The layout as last rendered, read by the checks below. */
let layout: (Layout & LayoutActions) | undefined;

/** The workbench's events as last rendered. */
let events: readonly OutputEntry[] = [];

function Probe(): null {
  layout = useLayout();
  events = useOutputLog();

  return null;
}

/**
 * The layout as the provider holds it now.
 * @returns The layout.
 * @throws Error before the provider has rendered.
 */
function current(): Layout & LayoutActions {
  if (layout === undefined) {
    throw new Error("the layout has not rendered");
  }

  return layout;
}

describe("the workbench's layout", () => {
  beforeEach(() => {
    clearLog();
    act(() => {
      root.render(themed(createElement(LayoutProvider, null, createElement(Probe))));
    });
  });

  /** A new provider reads local storage afresh, as a page load does. */
  function reload(): void {
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    act(() => {
      root.render(themed(createElement(LayoutProvider, null, createElement(Probe))));
    });
  }

  it("moves the source to the bottom and shows it there, then hides and shows it in place", () => {
    act(() => {
      current().place("source", "bottom");
    });
    expect(current()).toMatchObject({
      active: { bottom: "source" },
      bottomOpen: true,
      placement: { source: "bottom" },
    });
    act(() => {
      current().toggle("source");
    });
    expect(current().bottomOpen).toBe(false);
    act(() => {
      current().toggle("source");
    });
    expect(current()).toMatchObject({ active: { bottom: "source" }, bottomOpen: true });
  });

  it("moves the source to the main area, showing it in place of the world", () => {
    act(() => {
      current().place("source", "main");
    });
    expect(current().active.main).toBe("source");
    act(() => {
      current().toggle("source");
    });
    expect(current().active.main).toBe("world");
  });

  /** The arrangement itself, without the functions that change it. */
  function arrangement(): unknown {
    return JSON.parse(JSON.stringify({ ...current(), shown: [...current().shown] }));
  }

  /** The changes a page makes to widen the source, and the dock the source was in. */
  const WIDENINGS: readonly {
    readonly change: (layout: Layout & LayoutActions) => void;
    readonly from: Dock;
    readonly way: string;
  }[] = (["left", "right", "bottom"] as const).flatMap((from) => [
    {
      change: (layout) => {
        layout.place("source", "main");
      },
      from,
      way: "moving it to the main area",
    },
    {
      change: (layout) => {
        layout.place("source", "main");
        layout.toggleSidePanel();
      },
      from,
      way: "moving it to the main area and hiding the side panel",
    },
    {
      change: (layout) => {
        layout.toggleSidePanel();
        layout.setRightWidth(SOURCE_WIDTH.max);
      },
      from,
      way: "hiding the side panel and widening the right dock",
    },
  ]);
  it.each(WIDENINGS)("takes back $way from the $from dock", ({ change, from }) => {
    act(() => {
      current().place("source", from);
    });
    const before = arrangement();
    let takeBack: (() => void) | undefined;
    act(() => {
      takeBack = current().undoable(() => {
        change(current());
      });
    });
    expect(arrangement()).not.toEqual(before);
    act(() => {
      takeBack?.();
    });
    expect(arrangement()).toEqual(before);
  });

  it("keeps what was changed since, in taking back a change", () => {
    let takeBack: (() => void) | undefined;
    act(() => {
      takeBack = current().undoable(() => {
        current().place("source", "main");
        current().setRightWidth(SOURCE_WIDTH.max);
      });
    });
    act(() => {
      current().place("plots", "right");
      current().setRightWidth(SOURCE_WIDTH.min);
    });
    act(() => {
      takeBack?.();
    });
    expect(current()).toMatchObject({
      active: { main: "world" },
      placement: { plots: "right", source: "right" },
      rightWidth: SOURCE_WIDTH.min,
    });
  });

  it("keeps the layout in one validated entry that a reload reads back", () => {
    act(() => {
      current().place("parameters", "bottom");
      current().setSideWidth(SIDE_WIDTH.min + 1);
    });
    const text = window.localStorage.getItem(STORAGE_KEY);
    expect(text).not.toBeNull();
    expect(loadStored(text).stored).toMatchObject({
      placement: { parameters: "bottom" },
      sizes: { left: SIDE_WIDTH.min + 1 },
    });
    reload();
    expect(current()).toMatchObject({
      placement: { parameters: "bottom" },
      sideWidth: SIDE_WIDTH.min + 1,
    });
  });

  it("opens an entry that is not a valid layout as the defaults and says so in the events", () => {
    window.localStorage.setItem(STORAGE_KEY, '{"version":1,"placement":{"source":"top"}}');
    reload();
    expect(current().placement.source).toBe("right");
    expect(
      events.some((entry) => entry.level === "problem" && entry.message.includes("saved layout")),
    ).toBe(true);
  });

  it("restores every choice on reset, and forgets the stored entry", () => {
    act(() => {
      current().place("source", "bottom");
      current().place("plots", "left");
    });
    act(() => {
      current().reset();
    });
    expect(current()).toMatchObject({
      bottomOpen: false,
      placement: DEFAULT_PLACEMENT,
      side: "models",
    });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
