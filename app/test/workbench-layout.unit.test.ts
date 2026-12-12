// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filterParameters } from "../src/components/parameter-filter.ts";
import { cellAt, placementOf } from "../src/model/stage-geometry.ts";
import { LayoutProvider, useLayout } from "../src/workbench/layout.tsx";
import type { Layout, LayoutActions } from "../src/workbench/layout.tsx";
import { InSlot, registerSlot, Slot } from "../src/workbench/slots.tsx";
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
    expect(cellAt({ x: 51, y: 1 }, placement, { height: 10, width: 10 })).toEqual({ x: 0, y: 0 });
    expect(cellAt({ x: 150.9, y: 100.9 }, placement, { height: 10, width: 10 })).toEqual({
      x: 9,
      y: 9,
    });
    expect(cellAt({ x: 50, y: 50 }, placement, { height: 10, width: 10 })).toBeUndefined();
    expect(cellAt({ x: 151, y: 50 }, placement, { height: 10, width: 10 })).toBeUndefined();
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
    registerSlot("plots", null);
  });
});

/** The layout as last rendered, read by the checks below. */
let layout: (Layout & LayoutActions) | undefined;

function Probe(): null {
  layout = useLayout();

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
    act(() => {
      root.render(themed(createElement(LayoutProvider, null, createElement(Probe))));
    });
  });

  it("docks the source in the bottom panel and shows it there, then hides and shows it in place", () => {
    act(() => {
      current().setSourceDock("bottom");
    });
    expect(current()).toMatchObject({
      bottomOpen: true,
      bottomTab: "source",
      sourceDock: "bottom",
    });
    act(() => {
      current().toggleSource();
    });
    expect(current().bottomOpen).toBe(false);
    act(() => {
      current().toggleSource();
    });
    expect(current()).toMatchObject({ bottomOpen: true, bottomTab: "source" });
  });

  it("docks the source as a tab of the main area, showing it in place of the world", () => {
    act(() => {
      current().setSourceDock("main");
    });
    expect(current()).toMatchObject({ modelView: "source", sourceDock: "main" });
    act(() => {
      current().toggleSource();
    });
    expect(current().modelView).toBe("stage");
  });

  it("reveals a hidden source when the program's view is picked, and keeps the view", () => {
    act(() => {
      current().setModelView("stage");
    });
    act(() => {
      current().setEditorView("code");
    });
    expect(current()).toMatchObject({ editorView: "code", modelView: "split" });
  });

  it("opens the model view at a tab, and keeps a stale stored choice from opening anything else", () => {
    act(() => {
      current().showModelTab("inspector");
    });
    expect(current()).toMatchObject({ modelTab: "inspector", side: "model" });
    window.localStorage.setItem("motes-layout-source-dock", JSON.stringify("left"));
    // A new provider reads local storage afresh, as a page load does.
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    act(() => {
      root.render(themed(createElement(LayoutProvider, null, createElement(Probe))));
    });
    expect(current().sourceDock).toBe("right");
  });

  it("restores every choice on reset", () => {
    act(() => {
      current().setSourceDock("bottom");
      current().showModelTab("layers");
      current().setEditorView("split");
    });
    act(() => {
      current().reset();
    });
    expect(current()).toMatchObject({
      bottomOpen: false,
      editorView: "blocks",
      modelTab: "parameters",
      side: "models",
      sourceDock: "right",
    });
  });
});
