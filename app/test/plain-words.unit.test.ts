// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findModel } from "../src/catalogue.ts";
import { ParametersPanel, PlotsPanel, RunTable } from "../src/components/model-panels.tsx";
import { AskToRun } from "../src/experiments/components/ask-to-run.tsx";
import { CommandPanel } from "../src/experiments/components/command-panel.tsx";
import { createRunner } from "../src/runner.ts";
import { LayoutProvider } from "../src/workbench/layout.tsx";
import { PAGE_ID } from "../src/workbench/page-focus.ts";
import type { FrameResponse } from "@mearman/motes/web";
import { control, mount, press } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

let page: Mounted | undefined;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

/**
 * The files of the app's source that say something.
 * @param words - What they say.
 * @returns Their paths within the source.
 * @throws Error when no source is found, which would say nothing whatever the words.
 */
function sourcesSaying(words: Readonly<RegExp>): readonly string[] {
  const source = join(import.meta.dirname, "..", "src");
  const files = readdirSync(source, { encoding: "utf8", recursive: true }).filter((file) =>
    /\.tsx?$/u.test(file),
  );
  if (files.length === 0) {
    throw new Error(`there is no source in ${source}`);
  }

  return files.filter((file) => words.test(readFileSync(join(source, file), "utf8")));
}

/** The first frame of the Game of Life, with the metrics it has taken away. */
function withoutMetrics(): FrameResponse {
  let frame: FrameResponse | undefined;
  createRunner((response) => {
    if (response.type === "frame") {
      frame = response;
    }
  })({
    model: "life",
    seed: 1,
    tick: 0,
    type: "init",
    values: {},
    view: { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 },
  });
  if (frame === undefined) {
    throw new Error("the Game of Life drew no frame");
  }

  return { ...frame, metrics: {}, series: {} };
}

describe("a panel of a model that has nothing for it", () => {
  it("says that there are no parameters", () => {
    const life = findModel("life");
    if (life === undefined) {
      throw new Error("the engine registers no life model");
    }
    page = mount(
      createElement(ParametersPanel, {
        experiment: undefined,
        model: { ...life, defaults: {}, parameters: {} },
        onChange: vi.fn<() => void>(),
        values: {},
      }),
    );
    expect(page.container.textContent).toMatch(/This model has no parameters\.$/u);
  });

  it("says that there are no metrics, in the plots and in the table", () => {
    const frame = withoutMetrics();
    page = mount(createElement(PlotsPanel, { frame }));
    expect(page.container.textContent).toMatch(/This model has no metrics to plot\.$/u);
    page.draw(createElement(RunTable, { frame }));
    expect(page.container.textContent).toMatch(/This model has no metrics to list\.$/u);
  });
});

describe("the experiment's command", () => {
  it("says what it leaves out before the command and on the button that copies it", () => {
    const onCopy = vi.fn<() => void>();
    const command = "motes search life";
    page = mount(
      createElement(CommandPanel, {
        command: { command, unsupported: ["the bound on alive"] },
        onCopy,
      }),
    );
    const said = page.container.textContent;
    expect(said.indexOf("no flag for the bound on alive")).toBeGreaterThanOrEqual(0);
    expect(said.indexOf("no flag for the bound on alive")).toBeLessThan(said.indexOf(command));
    expect(control(page.container, "Copy command without that setting")).toBeDefined();
    page.draw(createElement(CommandPanel, { command: { command, unsupported: [] }, onCopy }));
    expect(control(page.container, "Copy command")).toBeDefined();
  });
});

describe("the workbench", () => {
  it("takes the first stop of the keyboard past the header to the page, keeping the address", async () => {
    // The build writes these into the app; the status bar reads the build's name and the size of the Python runtime.
    vi.stubGlobal("__MOTES_BUILD_ID__", "test");
    vi.stubGlobal("__MOTES_PYTHON_RUNTIME__", { cache: "test", files: [{ bytes: 1 }] });
    const { Workbench } = await import("../src/workbench/workbench.tsx");
    window.history.replaceState(undefined, "", "#/mine");
    page = mount(
      createElement(
        LayoutProvider,
        null,
        createElement(Workbench, { children: "The page", route: { kind: "my-models" } }),
      ),
    );
    const [first] = page.container.querySelectorAll<HTMLElement>(
      'a[href], button, input, [tabindex="0"]',
    );
    expect(first?.textContent).toBe("Skip to content");
    await press(page.container, "Skip to content");
    expect(document.activeElement?.id).toBe(PAGE_ID);
    expect(window.location.hash).toBe("#/mine");
  });
});

describe("the question before a model's code runs", () => {
  it("says the code is not the site's, which holds of a link's code and of pasted code", () => {
    page = mount(createElement(AskToRun, { onRun: vi.fn<() => void>(), source: "import motes" }));
    expect(page.container.textContent).toContain("is not part of this site");
    expect(sourcesSaying(/code came (?:with|from) the link/iu)).toEqual([]);
  });
});

describe("the digest of a world", () => {
  it("is called a digest wherever the app writes it, never by what the engine takes it of", () => {
    expect(sourcesSaying(/snapshot digest/iu)).toEqual([]);
  });
});
