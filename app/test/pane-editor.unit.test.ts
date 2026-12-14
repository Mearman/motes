// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANE_KEYS } from "../src/document-editor/pane-choice.ts";
import { PaneEditor } from "../src/document-editor/pane-editor.tsx";
import { stubMatchMedia, themed } from "./themed.ts";

const NARROW_WIDTH_PX = 540;
const MID_WIDTH_PX = 800;
const TWO_VIEW_WIDTH_PX = 892;
const BLOCKS_AND_CODE_WIDTH_PX = 950;
const ALL_VIEWS_WIDTH_PX = 1300;
const SAMPLE_HEIGHT_PX = 400;

let container: HTMLDivElement;
let root: Root;

const observers = new Set<{
  readonly callback: ResizeObserverCallback;
  readonly observer: ResizeObserver;
  readonly targets: Set<Element>;
}>();

function entryFor(target: Element, width: number): ResizeObserverEntry {
  return {
    borderBoxSize: [],
    contentBoxSize: [],
    contentRect: {
      bottom: SAMPLE_HEIGHT_PX,
      height: SAMPLE_HEIGHT_PX,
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

function resizeTo(width: number): void {
  act(() => {
    for (const record of observers) {
      const entries = [...record.targets].map((target) => entryFor(target, width));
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

    // Turning on TypeScript shows TypeScript alone (does not resurrect Python).
    clickToggle("TypeScript");
    expect(shownPaneNames()).toEqual(["TypeScript"]);
    expect(switcher()).toBeNull();

    // Turning on Python fits alongside TypeScript (352 + 352 = 704 <= 800).
    clickToggle("Python");
    expect(shownPaneNames()).toEqual(["TypeScript", "Python"]);
    expect(switcher()).toBeNull();

    // Clicking Blocks switches to Blocks while keeping all three toggle buttons visible.
    clickToggle("Blocks");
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
