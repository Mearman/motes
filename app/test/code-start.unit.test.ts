// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeModel } from "../src/components/code-model.tsx";
import type { DescribeResult } from "../src/runtime/describe-protocol.ts";
import { findModel } from "../src/catalogue.ts";
import { defaultState } from "../src/viewer-state.ts";
import { LayoutProvider } from "../src/workbench/layout.tsx";
import { PAGE_ID } from "../src/workbench/page-focus.ts";
import { Slot } from "../src/workbench/slots.tsx";
import { control, mount, press } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

/** The answer to each start of the code, in order; a start with none left waits for ever, as a slow one does. */
let answers: DescribeResult[] = [];
/** How many times the code has been started. */
let started = 0;

const describeCode = vi.hoisted(() => vi.fn<(source: string) => Promise<DescribeResult>>());
/** What the stage's worker last reported: nothing, as while it starts, unless a test says it failed. */
const runner = vi.hoisted((): { error: string | undefined } => ({ error: undefined }));

vi.mock("../src/runtime/describe-client.ts", () => ({ describeInWorker: describeCode }));
vi.mock("../src/runtime/python-client.ts", () => ({
  createPythonClient: () => ({ describe: describeCode, run: vi.fn(), stop: vi.fn() }),
  runPythonModel: vi.fn(),
}));
// The stage's own worker is not under test: it sends no frame.
vi.mock("../src/hooks/use-runner.ts", () => ({
  useRunner: () => ({
    clearInspection: vi.fn(),
    send: vi.fn(),
    snapshot: { error: runner.error, frame: undefined, inspection: undefined, ready: undefined },
  }),
}));

function example(...path: readonly string[]): string {
  return readFileSync(join(import.meta.dirname, "..", "..", ...path), "utf8");
}

const SOURCES = {
  python: example("examples", "python", "model", "life.py"),
  typescript: example("examples", "typescript", "model", "life.ts"),
} as const;
const ENGINE_ONLY = example("test", "fixtures", "code", "engine-only.ts");

function life(): Exclude<ReturnType<typeof findModel>, undefined> {
  const found = findModel("life");
  if (found === undefined) {
    throw new Error("the engine registers no life model");
  }

  return found;
}

const LIFE = life();
const FAILURE = 'NameError: name "grid" is not defined';

let page: Mounted;

/** Draws the page of a model written as code, in the main area the workbench gives it. */
function open(language: "python" | "typescript", source: string): void {
  page = mount(
    createElement(
      LayoutProvider,
      null,
      createElement(
        "main",
        { id: PAGE_ID, tabIndex: -1 },
        createElement(Slot, { name: "parameters" }),
        createElement(CodeModel, {
          language,
          onDialect: vi.fn<(text: string) => void>(),
          source,
          state: defaultState(LIFE),
        }),
      ),
    ),
  );
}

/** The stage's part of the page, without the source panel. */
function stage(): HTMLElement {
  const found = page.container.querySelector<HTMLElement>('[aria-label="Model pane"]');
  if (found === null) {
    throw new Error("the page has no stage");
  }

  return found;
}

beforeEach(() => {
  answers = [];
  started = 0;
  runner.error = undefined;
  describeCode.mockImplementation(async () => {
    const answer = answers[started];
    started += 1;

    return answer ?? new Promise<DescribeResult>(() => undefined);
  });
});

afterEach(() => {
  page.unmount();
});

describe("the stage of a model written as code", () => {
  it.each(["typescript", "python"] as const)(
    "starts %s from a button on the stage, and only once it is pressed",
    async (language) => {
      open(language, SOURCES[language]);
      expect(started).toBe(0);
      expect(page.container.querySelector('[data-slot="parameters"]')?.textContent).toMatch(
        /^Nothing to show/u,
      );
      await press(stage(), "Run the code");
      expect(started).toBe(1);
      expect(stage().querySelector('[role="status"]')?.textContent).toBe(
        language === "python" ? "Starting Python and building the model." : "Building the model.",
      );
      // A second press while it starts does nothing, and the button keeps the focus.
      await press(stage(), "Run the code");
      expect(started).toBe(1);
      expect(document.activeElement).toBe(control(stage(), "Run the code"));
    },
  );

  it("names no internals in what it says before the code runs", () => {
    for (const language of ["typescript", "python"] as const) {
      open(language, SOURCES[language]);
      expect(page.container.textContent).not.toMatch(/worker|Pyodide|sandbox/iu);
      if (language === "typescript") {
        page.unmount();
      }
    }
  });

  it("shows why the code gave no world where the button is, and runs it again on request", async () => {
    answers = [
      { line: undefined, message: FAILURE, type: "failed" },
      { definition: LIFE, type: "described" },
    ];
    open("python", SOURCES.python);
    await press(stage(), "Run the code");
    expect(stage().textContent).toContain("The code did not run");
    expect(stage().textContent).toContain(FAILURE);
    expect(document.activeElement).toBe(control(stage(), "Run the code again"));
    await press(stage(), "Run the code again");
    expect(started).toBe(2);
    expect(stage().textContent).not.toContain(FAILURE);
    expect(stage().textContent).toContain("Starting Python and building the model.");
  });

  it("gives the page the focus the button held once the world takes its place", async () => {
    answers = [{ definition: LIFE, type: "described" }];
    open("typescript", SOURCES.typescript);
    await press(stage(), "Run the code");
    await act(async () => Promise.resolve());
    expect(control(stage(), "Run the code")).toBeUndefined();
    expect(document.activeElement?.id).toBe(PAGE_ID);
  });

  it("says on screen what it waits for before the first frame, and stops waiting when the model stops", async () => {
    answers = [{ definition: LIFE, type: "described" }];
    open("typescript", SOURCES.typescript);
    await press(stage(), "Run the code");
    await act(async () => Promise.resolve());
    expect(stage().textContent).toContain("Building the model.");
    page.unmount();

    started = 0;
    runner.error = FAILURE;
    open("typescript", SOURCES.typescript);
    await press(stage(), "Run the code");
    await act(async () => Promise.resolve());
    expect(stage().textContent).toContain("The model did not start");
    expect(stage().textContent).toContain(FAILURE);
    expect(stage().textContent).not.toContain("Building the model.");
  });

  it("offers no start for code the stage cannot run", () => {
    open("typescript", ENGINE_ONLY);
    expect(control(stage(), "Run the code")).toBeUndefined();
    expect(stage().textContent).toContain("gives the stage no layers or metrics to draw");
  });
});
