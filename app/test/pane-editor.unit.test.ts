// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANE_KEYS } from "../src/document-editor/pane-choice.ts";
import { PaneEditor } from "../src/document-editor/pane-editor.tsx";
import { GrowContext } from "../src/document-editor/grow.ts";
import type { Grow, MakeRoom } from "../src/document-editor/grow.ts";
import { PANE_MIN_PX } from "../src/document-editor/panes.ts";
import { NARROW_QUERY } from "../src/workbench/layout.tsx";
import { BLOCKS_PANE_MIN_PX } from "../src/workbench/sizes.ts";
import { stubMatchMedia, themed } from "./themed.ts";

const NARROW_WIDTH_PX = 540;
const MID_WIDTH_PX = 800;
const TWO_VIEW_WIDTH_PX = 892;
const BLOCKS_AND_CODE_WIDTH_PX = 950;
const ALL_VIEWS_WIDTH_PX = 1300;
/** The least width all three views fit side by side in. */
const ALL_VIEWS_MIN_PX = PANE_MIN_PX.blocks + PANE_MIN_PX.typescript + PANE_MIN_PX.python;
const SAMPLE_HEIGHT_PX = 400;

/** A place whose changes cannot be taken back, which the checks here do not ask of it. */
function undoable(change: () => void): () => void {
  change();

  return () => undefined;
}

let container: HTMLDivElement;
let root: Root;

const observers = new Set<{
  readonly callback: ResizeObserverCallback;
  readonly observer: ResizeObserver;
  readonly targets: Set<Element>;
}>();

function entryFor(
  target: Element,
  width: number,
  height: number = SAMPLE_HEIGHT_PX,
): ResizeObserverEntry {
  return {
    borderBoxSize: [],
    contentBoxSize: [],
    contentRect: {
      bottom: height,
      height,
      left: 0,
      right: width,
      toJSON: () => ({}),
      top: 0,
      width,
      x: 0,
      y: 0,
    },
    devicePixelContentBoxSize: [],
    target,
  };
}

class MeasuredResizeObserver implements ResizeObserver {
  private readonly record: {
    readonly callback: ResizeObserverCallback;
    readonly observer: ResizeObserver;
    readonly targets: Set<Element>;
  };

  public constructor(callback: ResizeObserverCallback) {
    this.record = { callback, observer: this, targets: new Set() };
    observers.add(this.record);
  }

  public observe(target: Element): void {
    this.record.targets.add(target);
  }

  public unobserve(target: Element): void {
    this.record.targets.delete(target);
  }

  public disconnect(): void {
    this.record.targets.clear();
    observers.delete(this.record);
  }
}

function resizeTo(width: number, height: number = SAMPLE_HEIGHT_PX): void {
  act(() => {
    for (const record of observers) {
      const entries = [...record.targets].map((target) => entryFor(target, width, height));
      if (entries.length > 0) {
        record.callback(entries, record.observer);
      }
    }
  });
}

function renderEditor(width: number): void {
  act(() => {
    root.render(
      themed(
        createElement(PaneEditor, {
          renderPane: (pane) => createElement("div", { "data-pane": pane }, pane),
        }),
      ),
    );
  });
  resizeTo(width);
}

function shownPaneNames(): readonly string[] {
  return [...container.querySelectorAll('[aria-label="Model editor"] > div > section')].map(
    (section) => section.getAttribute("aria-label") ?? "",
  );
}

function switcher(): HTMLElement | null {
  return container.querySelector('[role="radiogroup"][aria-label="View shown"]');
}

function toggles(): HTMLElement | null {
  return container.querySelector('[role="group"][aria-label="Views"]');
}

function toggleLabels(): readonly string[] {
  const group = toggles();

  return group === null
    ? []
    : [...group.querySelectorAll("button")].map((button) => button.textContent);
}

function clickToggle(name: string): void {
  const group = toggles();
  const button =
    group === null
      ? undefined
      : [...group.querySelectorAll("button")].find((candidate) => candidate.textContent === name);
  if (button === undefined) {
    throw new Error(`no ${name} toggle button`);
  }
  act(() => {
    button.click();
  });
}

/** The title of the dialog that asks how to show a view that does not fit, or undefined while none is open. */
function dialogTitle(): string | undefined {
  const dialog = document.querySelector('[role="dialog"]');
  const title = dialog?.getAttribute("aria-labelledby");

  return title === undefined || title === null
    ? undefined
    : (document.getElementById(title)?.textContent ?? undefined);
}

function chooseInDialog(name: string): void {
  const button = [...document.querySelectorAll('[role="dialog"] button')].find(
    (candidate) => candidate.textContent === name,
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`no ${name} choice`);
  }
  act(() => {
    button.click();
  });
}

function switcherLabels(): readonly string[] {
  const group = switcher();

  return group === null
    ? []
    : [...group.querySelectorAll("label")].map((label) => label.textContent);
}

function pickSwitch(name: string): void {
  const group = switcher();
  const label =
    group === null
      ? undefined
      : [...group.querySelectorAll("label")].find((candidate) => candidate.textContent === name);
  const input =
    label === undefined
      ? null
      : (group?.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`) ?? null);
  if (input === null) {
    throw new Error(`no ${name} switcher option`);
  }
  act(() => {
    input.click();
  });
}

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  stubMatchMedia();
  window.localStorage.clear();
  observers.clear();
  Object.defineProperty(window, "ResizeObserver", {
    configurable: true,
    value: MeasuredResizeObserver,
  });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
    callback(0);

    return 0;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  observers.clear();
  vi.restoreAllMocks();
});

describe("the pane editor's view controls", () => {
  it.each(["typescript", "python"] as const)(
    "keeps all three views in fixed order in a narrow panel (540 px < 704 px) even starting from %s alone",
    (initial) => {
      window.localStorage.setItem(PANE_KEYS.panes, initial);
      renderEditor(NARROW_WIDTH_PX);
      expect(toggles()).toBeNull();
      expect(switcherLabels()).toEqual(["Blocks", "TypeScript", "Python"]);

      pickSwitch("Blocks");
      expect(shownPaneNames()).toEqual(["Blocks"]);
      expect(toggles()).toBeNull();
      expect(switcherLabels()).toEqual(["Blocks", "TypeScript", "Python"]);

      const other = initial === "typescript" ? "Python" : "TypeScript";
      pickSwitch(other);
      expect(shownPaneNames()).toEqual([other]);
      expect(switcherLabels()).toEqual(["Blocks", "TypeScript", "Python"]);
    },
  );

  it("shows toggle buttons at 800 px without resurrecting hidden views or morphing into a switcher", () => {
    renderEditor(MID_WIDTH_PX);
    expect(switcher()).toBeNull();
    expect(toggleLabels()).toEqual(["Blocks", "TypeScript", "Python"]);
    expect(shownPaneNames()).toEqual(["Blocks"]);

    // Clicking the only shown view must not turn it off or pop hidden views open.
    clickToggle("Blocks");
    expect(shownPaneNames()).toEqual(["Blocks"]);
    expect(switcher()).toBeNull();

    // Turning on TypeScript, which does not fit beside the blocks, asks before the blocks make way, and then shows TypeScript alone (does not resurrect Python).
    clickToggle("TypeScript");
    expect(dialogTitle()).toBe("Show TypeScript");
    expect(shownPaneNames()).toEqual(["Blocks"]);
    chooseInDialog("Show TypeScript in place of Blocks");
    expect(dialogTitle()).toBeUndefined();
    expect(shownPaneNames()).toEqual(["TypeScript"]);
    expect(switcher()).toBeNull();

    // Turning on Python fits alongside TypeScript (352 + 352 = 704 <= 800).
    clickToggle("Python");
    expect(shownPaneNames()).toEqual(["TypeScript", "Python"]);
    expect(switcher()).toBeNull();

    // Turning Blocks on in place of both, as chosen, keeps all three toggle buttons visible.
    clickToggle("Blocks");
    expect(shownPaneNames()).toEqual(["TypeScript", "Python"]);
    chooseInDialog("Show Blocks in place of TypeScript and Python");
    expect(shownPaneNames()).toEqual(["Blocks"]);
    expect(switcher()).toBeNull();
    expect(toggleLabels()).toEqual(["Blocks", "TypeScript", "Python"]);

    // Widening the panel brings back the views displaced by Blocks.
    resizeTo(BLOCKS_AND_CODE_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Blocks", "Python"]);
    resizeTo(ALL_VIEWS_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript", "Python"]);
  });

  it("turns off one of two shown views at 892 px without popping the third hidden view open", () => {
    renderEditor(TWO_VIEW_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript"]);

    clickToggle("TypeScript");
    expect(shownPaneNames()).toEqual(["Blocks"]);

    clickToggle("Python");
    expect(shownPaneNames()).toEqual(["Blocks", "Python"]);
  });

  it("shows all three views at 1300 px and toggles any one off and back on", () => {
    renderEditor(ALL_VIEWS_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript", "Python"]);

    clickToggle("TypeScript");
    expect(shownPaneNames()).toEqual(["Blocks", "Python"]);

    clickToggle("TypeScript");
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript", "Python"]);
  });
});

/** The button that shows the blocks beside the code, or undefined where there is none. */
function splitButton(): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === "Split");
}

/** What the Split button is described as to assistive technology, or undefined where nothing describes it. */
function splitDescription(): string | undefined {
  const id = splitButton()?.getAttribute("aria-describedby");

  return typeof id === "string" ? document.getElementById(id)?.textContent : undefined;
}

/**
 * The change that hides the side panel to widen the editor's place.
 * @param make - What making the change calls.
 * @param room - How many pixels wider the editor can be with it.
 * @returns The change.
 */
function hiding(make: (pixels: number) => void, room: number): MakeRoom {
  return { effect: "with the side panel hidden", label: "Hide the side panel", make, room };
}

function pressSplit(): void {
  const button = splitButton();
  if (button === undefined) {
    throw new Error("there is no Split button");
  }
  act(() => {
    button.click();
  });
}

describe("the pane editor's Split button", () => {
  /** A place that cannot be widened at all. */
  const FIXED: Grow = {
    changes: [],
    measured: true,
    undoable,
    widest: undefined,
    room: 0,
    widen: vi.fn<(pixels: number) => void>(),
  };

  function renderIn(grow: Grow, width: number, height?: number): readonly number[] {
    const enlargements: number[] = [];
    act(() => {
      root.render(
        themed(
          createElement(
            GrowContext,
            { value: grow },
            createElement(PaneEditor, {
              blocksNeedHeight: true,
              onEnlarge: (lacking) => {
                enlargements.push(lacking);
              },
              renderPane: (pane) => createElement("div", { "data-pane": pane }, pane),
            }),
          ),
        ),
      );
    });
    resizeTo(width, height);

    return enlargements;
  }

  it("shows the blocks beside the code read last, and goes back to one view", () => {
    window.localStorage.setItem(PANE_KEYS.panes, "python");
    renderIn(FIXED, TWO_VIEW_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Python"]);
    expect(splitButton()?.getAttribute("aria-pressed")).toBe("false");

    pressSplit();
    expect(shownPaneNames()).toEqual(["Blocks", "Python"]);
    expect(splitButton()?.getAttribute("aria-pressed")).toBe("true");

    expect(splitDescription()).toMatch(/^Show one view again/u);

    pressSplit();
    expect(shownPaneNames()).toEqual(["Python"]);
    expect(splitButton()?.getAttribute("aria-pressed")).toBe("false");
  });

  it("takes back what it changed of the page at the next press, and only that press's changes", () => {
    const undo = vi.fn<() => void>();
    const make = vi.fn<(pixels: number) => void>();
    renderIn(
      {
        ...FIXED,
        changes: [hiding(make, ALL_VIEWS_WIDTH_PX)],
        undoable: (change) => {
          change();

          return undo;
        },
      },
      NARROW_WIDTH_PX,
    );
    pressSplit();
    expect(make).toHaveBeenCalledTimes(1);
    resizeTo(TWO_VIEW_WIDTH_PX);
    expect(splitDescription()).toMatch(/as it was before the split$/u);
    expect(undo).not.toHaveBeenCalled();
    pressSplit();
    expect(undo).toHaveBeenCalledTimes(1);

    // A split changed by hand is not that press's any more.
    resizeTo(NARROW_WIDTH_PX);
    pressSplit();
    resizeTo(TWO_VIEW_WIDTH_PX);
    clickToggle("Blocks");
    clickToggle("Blocks");
    expect(splitDescription()).toBe("Show one view again");
    pressSplit();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("widens its place, or makes the wider change it offers, for the two views", () => {
    const widen = vi.fn<(pixels: number) => void>();
    renderIn({ ...FIXED, room: ALL_VIEWS_WIDTH_PX, widen }, NARROW_WIDTH_PX);
    pressSplit();
    const lacking = PANE_MIN_PX.blocks + PANE_MIN_PX.typescript - NARROW_WIDTH_PX;
    expect(widen).toHaveBeenCalledWith(lacking);
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript"]);
    pressSplit();

    const make = vi.fn<(pixels: number) => void>();
    renderIn({ ...FIXED, changes: [hiding(make, ALL_VIEWS_WIDTH_PX)] }, NARROW_WIDTH_PX - 1);
    expect(splitDescription()).toMatch(/with the side panel hidden$/u);
    pressSplit();
    expect(make).toHaveBeenCalledWith(lacking + 1);
  });

  it("fits its views to the width it has once its place is made narrow again", () => {
    renderIn({ ...FIXED, room: ALL_VIEWS_WIDTH_PX }, NARROW_WIDTH_PX);
    pressSplit();
    resizeTo(TWO_VIEW_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript"]);
    resizeTo(NARROW_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Blocks"]);
  });

  it("says why it cannot show both where nothing gives them the width, and changes nothing", () => {
    renderIn(FIXED, MID_WIDTH_PX);
    const button = splitButton();
    expect(button?.getAttribute("aria-disabled")).toBe("true");
    expect(splitDescription()).toMatch(/no room.*Make the window wider\.$/u);
    // Closing panels is offered only where that alone gives the room.
    renderIn({ ...FIXED, widest: TWO_VIEW_WIDTH_PX }, MID_WIDTH_PX);
    expect(splitDescription()).toMatch(/or close the other panels\.$/u);
    pressSplit();
    expect(shownPaneNames()).toEqual(["Blocks"]);
  });

  it("asks for the height the blocks lack in a panel too short for them", () => {
    const height = BLOCKS_PANE_MIN_PX - 1;
    const enlargements = renderIn(FIXED, TWO_VIEW_WIDTH_PX, height);
    expect(shownPaneNames()).not.toContain("Blocks");
    pressSplit();
    expect(enlargements).toEqual([BLOCKS_PANE_MIN_PX - height]);
    resizeTo(TWO_VIEW_WIDTH_PX, BLOCKS_PANE_MIN_PX);
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript"]);
  });

  it("is not offered on a phone, which shows one view at a time", () => {
    stubMatchMedia([NARROW_QUERY]);
    // The stub replaces the observer that measures, which the editor needs to say what fits.
    Object.defineProperty(window, "ResizeObserver", {
      configurable: true,
      value: MeasuredResizeObserver,
    });
    renderIn(FIXED, NARROW_WIDTH_PX);
    expect(splitButton()).toBeUndefined();
  });
});

describe("the pane editor in a place that can widen", () => {
  function renderGrowing(width: number, grow: Grow): void {
    act(() => {
      root.render(
        themed(
          createElement(
            GrowContext,
            { value: grow },
            createElement(PaneEditor, {
              renderPane: (pane) => createElement("div", { "data-pane": pane }, pane),
            }),
          ),
        ),
      );
    });
    resizeTo(width);
  }

  it("widens its place for a view turned on that fits there, turning no view off", () => {
    const widen = vi.fn<(pixels: number) => void>();
    renderGrowing(TWO_VIEW_WIDTH_PX, {
      changes: [],
      measured: true,
      undoable,
      widest: undefined,
      room: ALL_VIEWS_WIDTH_PX,
      widen,
    });
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript"]);

    clickToggle("Python");
    expect(widen).toHaveBeenCalledWith(ALL_VIEWS_MIN_PX - TWO_VIEW_WIDTH_PX);
    expect(dialogTitle()).toBeUndefined();
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript", "Python"]);
  });

  it("offers the wider change its place can make when widening alone is not enough, and makes it as chosen", () => {
    const make = vi.fn<(pixels: number) => void>();
    renderGrowing(TWO_VIEW_WIDTH_PX, {
      changes: [hiding(make, ALL_VIEWS_WIDTH_PX)],
      measured: true,
      undoable,
      widest: undefined,
      room: 0,
      widen: vi.fn<(pixels: number) => void>(),
    });

    clickToggle("Python");
    expect(dialogTitle()).toBe("Show Python");
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript"]);
    chooseInDialog("Hide the side panel to make room");
    expect(make).toHaveBeenCalledWith(ALL_VIEWS_MIN_PX - TWO_VIEW_WIDTH_PX);
    expect(shownPaneNames()).toEqual(["Blocks", "TypeScript", "Python"]);
  });

  it("leaves out a wider change that would still not make room", () => {
    renderGrowing(TWO_VIEW_WIDTH_PX, {
      changes: [hiding(vi.fn<(pixels: number) => void>(), 1)],
      measured: true,
      undoable,
      widest: undefined,
      room: 0,
      widen: vi.fn<(pixels: number) => void>(),
    });
    clickToggle("Python");
    const choices = [...document.querySelectorAll('[role="dialog"] button')].map(
      (button) => button.textContent,
    );
    expect(choices).toEqual(["Show Python in place of TypeScript", "Cancel"]);
  });
});

describe("the pane editor of blocks that need height", () => {
  const WIDE_PX = 1300;
  const enlargements: number[] = [];

  function renderBlocksEditor(): void {
    enlargements.length = 0;
    act(() => {
      root.render(
        themed(
          createElement(PaneEditor, {
            blocksNeedHeight: true,
            onEnlarge: (lacking: number) => {
              enlargements.push(lacking);
            },
            renderPane: (pane) => createElement("div", { "data-pane": pane }, pane),
          }),
        ),
      );
    });
  }

  function enlarge(): HTMLButtonElement | undefined {
    return [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Enlarge the panel for the blocks",
    );
  }

  it("draws no view until it has been measured, so blocks that are then held back are never started", () => {
    renderBlocksEditor();
    expect(shownPaneNames()).toEqual([]);
    resizeTo(WIDE_PX, BLOCKS_PANE_MIN_PX);
    expect(shownPaneNames()).toContain("Blocks");
  });

  it("shows the code in place of the blocks below their least height, with a button that asks for what they lack", () => {
    renderBlocksEditor();
    const height = BLOCKS_PANE_MIN_PX - 1;
    resizeTo(WIDE_PX, height);
    expect(shownPaneNames()).not.toContain("Blocks");
    expect(shownPaneNames().length).toBeGreaterThan(0);
    const button = enlarge();
    expect(button).toBeDefined();
    act(() => {
      button?.click();
    });
    expect(enlargements).toEqual([BLOCKS_PANE_MIN_PX - height]);
    resizeTo(WIDE_PX, BLOCKS_PANE_MIN_PX);
    expect(shownPaneNames()).toContain("Blocks");
    expect(enlarge()).toBeUndefined();
  });

  it("shows the blocks at any height when they do not need it", () => {
    renderEditor(WIDE_PX);
    resizeTo(WIDE_PX, 0);
    expect(shownPaneNames()).toContain("Blocks");
  });
});
