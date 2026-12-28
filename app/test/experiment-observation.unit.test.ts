// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import type { ReactElement } from "react";
import { observedNames } from "@mearman/motes-wasm";
import type { CandidateSummary, EvaluationRecord, LogSummary } from "@mearman/motes-wasm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExperimentForm } from "../src/experiments/components/experiment-form.tsx";
import {
  BestResult,
  ReplicateTable,
  runKey,
  RunTable,
} from "../src/experiments/components/results.tsx";
import type { Experiment } from "../src/experiments/experiment.ts";
import { madeFrom, shownRuns } from "../src/experiments/judging.ts";
import {
  metricGroups,
  samplesOf,
  STATISTICS,
  statisticsAmong,
  withTicks,
} from "../src/experiments/observation.ts";
import { findPreset } from "../src/experiments/presets.ts";
import { libraryTarget } from "../src/experiments/target.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { mount } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

const COEXISTENCE = "predator-prey-coexistence";
const CANDIDATE = 8;
const REPORTED = ["grass", "sheep", "wolves"] as const;
const LONG_RUN = 2000;
const HUNDRED_TICKS = 100;
/** The most times a test draws the form: once to show it and once for each change it makes. No test steps a model, so its length in ticks costs nothing. */
const DRAWS = 5;
/** What drawing the form once costs in milliseconds: the first test of the file, which draws it cold, took 694 ms for its five draws on a CI runner. */
const MS_PER_DRAW = 140;
/** A run of the example, observed as it is and longer. */
const WINDOW = { every: 4, from: 20 } as const;
const LONG_WINDOW = { every: 80, from: 400 } as const;
/** What the two replicates of a candidate read, each the lower of one population. */
const READINGS = [
  { sheep: 91, wolves: 3 },
  { sheep: 95, wolves: 2 },
] as const;

/** The worked example of the two populations, with what a test changes of it. */
function experimentWith(change: Partial<Experiment> = {}): Experiment {
  const preset = findPreset(COEXISTENCE);
  if (preset === undefined) {
    throw new Error("the example is not shipped");
  }

  return { ...preset.experiment, ...change };
}

const RECORDS: readonly EvaluationRecord[] = READINGS.map(({ sheep, wolves }, replicate) => ({
  candidate: { id: CANDIDATE, values: { sheep_reproduction: 0.1, wolf_reproduction: 0.05 } },
  metrics: Object.fromEntries(
    observedNames(REPORTED).map((name) => {
      const read = name === "sheep.min" ? sheep : wolves;

      return [name, name.endsWith(".min") ? read : 0];
    }),
  ),
  replicate,
  seed: replicate + 1,
}));
const LINKS = new Map(RECORDS.map((record) => [runKey(record), `#/run/${runKey(record)}`]));
/** The value a candidate of one objective is judged by and its replicate statistics, as the library's summary of the log gives them. */
const SHEEP = { high: 106, low: 80, mean: 93, standardError: 2, variance: 8, worst: 91 } as const;
const WOLVES = {
  high: 9,
  low: -4,
  mean: 2.5,
  standardError: 0.5,
  variance: 0.5,
  worst: 2,
} as const;
const JUDGED: CandidateSummary = {
  candidate: { id: CANDIDATE, values: { sheep_reproduction: 0.1, wolf_reproduction: 0.05 } },
  feasible: true,
  metrics: { "sheep.min": SHEEP.mean, "wolves.min": WOLVES.mean },
  // Told as the searcher minimises them, so the larger is the smaller.
  objectives: [-SHEEP.worst, -WOLVES.worst],
  rank: 0,
  replicates: {
    "sheep.min": { ...SHEEP, count: READINGS.length, interval: [SHEEP.low, SHEEP.high] },
    "wolves.min": { ...WOLVES, count: READINGS.length, interval: [WOLVES.low, WOLVES.high] },
  },
};
const SUMMARY: LogSummary = { candidates: [JUDGED], pending: 0 };

let page: Mounted | undefined;

afterEach(() => {
  page?.unmount();
  page = undefined;
});

/** Draws an element and gives its container. */
function drawn(element: ReactElement): HTMLElement {
  page?.unmount();
  page = mount(element);

  return page.container;
}

/** The labelled input of a form. */
function field(within: HTMLElement, label: string): HTMLInputElement {
  const found = [...within.querySelectorAll("label")].find((each) => each.textContent === label);
  const input = found === undefined ? undefined : document.getElementById(found.htmlFor);
  if (!(input instanceof HTMLInputElement)) {
    throw new TypeError(`no field ${label}`);
  }

  return input;
}

/** Types a value into a field, as React hears it. */
function fill(input: HTMLInputElement, value: string): void {
  act(() => {
    Reflect.set(HTMLInputElement.prototype, "value", value, input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The form over an experiment it changes, telling each change. */
function Editor(props: {
  readonly initial: Experiment;
  readonly onChange: (experiment: Experiment) => void;
}): ReactElement {
  const { initial, onChange } = props;
  const [experiment, setExperiment] = useState(initial);

  return createElement(ExperimentForm, {
    experiment,
    locked: false,
    metrics: REPORTED,
    model: libraryTarget("predator-prey"),
    onChange: (next: Experiment) => {
      onChange(next);
      setExperiment(next);
    },
  });
}

describe("observing the runs of an experiment", { timeout: budgetFor(DRAWS, MS_PER_DRAW) }, () => {
  it("starts after a warm-up and follows the length of the runs until it is set", () => {
    const { observe, ...unobserved } = experimentWith();
    expect(observe).toEqual(WINDOW);
    const onChange = vi.fn<(experiment: Experiment) => void>();
    const container = drawn(createElement(Editor, { initial: unobserved, onChange }));
    const box = field(container, "Observe each run on its way");
    act(() => {
      box.click();
    });
    expect(onChange.mock.lastCall?.[0].observe).toEqual(WINDOW);
    expect(container.textContent).toContain("21 samples of each run, from tick 20 to tick 100.");
    fill(field(container, "Ticks per run"), String(LONG_RUN));
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ observe: LONG_WINDOW, ticks: LONG_RUN });
    fill(field(container, "Ticks between samples"), "10");
    fill(field(container, "Ticks per run"), "500");
    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      observe: { ...LONG_WINDOW, every: 10 },
      ticks: 500,
    });
  });

  it("leaves an experiment that is not observed so when its length changes", () => {
    const { observe, ...unobserved } = experimentWith();
    expect(observe).toBeDefined();
    expect(withTicks(unobserved, LONG_RUN)).toEqual({ ...unobserved, ticks: LONG_RUN });
  });

  it("counts the samples up to the last that fits", () => {
    expect(samplesOf({ every: 30, from: 10 }, HUNDRED_TICKS)).toEqual({ count: 4, last: 100 });
    expect(samplesOf({ every: 40, from: 10 }, HUNDRED_TICKS)).toEqual({ count: 3, last: 90 });
  });

  it("lists each metric's statistics under it and explains every one the engine gives", () => {
    const names = observedNames(["sheep"]).filter((name) => name !== "sheep");
    expect(names.map((name) => name.slice("sheep.".length))).toEqual(Object.keys(STATISTICS));
    expect(
      metricGroups(REPORTED, true)
        .flatMap((group) => group.choices.map((choice) => choice.name))
        .toSorted(),
    ).toEqual([...observedNames(REPORTED)]);
    expect(metricGroups(["sheep"], false)).toEqual([
      { choices: [{ label: "sheep", name: "sheep" }], metric: "sheep" },
    ]);
    const container = drawn(
      createElement(Editor, { initial: experimentWith(), onChange: vi.fn<() => void>() }),
    );
    const list = container.querySelector("optgroup")?.parentElement;
    expect([...(list?.querySelectorAll("optgroup") ?? [])].map((group) => group.label)).toEqual(
      REPORTED,
    );
    for (const [name, { meaning }] of Object.entries(STATISTICS)) {
      expect(container.textContent).toContain(`${name}: ${meaning}`);
    }
  });

  it("says that one replicate leaves nothing to judge by the worst", () => {
    const container = drawn(
      createElement(Editor, {
        initial: experimentWith({ replicates: 1 }),
        onChange: vi.fn<() => void>(),
      }),
    );
    expect(container.textContent).toContain("With 1 replicate both are the same run");
  });
});

describe("the results of an experiment", () => {
  it("say how each value was made and open the run that decided it", () => {
    const experiment = experimentWith();
    expect(madeFrom(experiment)).toBe("the worst of 2 replicates");
    const container = drawn(
      createElement(BestResult, {
        experiment,
        links: LINKS,
        records: RECORDS,
        summary: SUMMARY,
      }),
    );
    expect(container.textContent).toContain("Each measured value is the worst of 2 replicates.");
    expect(
      [...container.querySelectorAll("a")].map((link) => [
        link.getAttribute("href"),
        link.textContent,
      ]),
    ).toEqual([
      ["#/run/8/0", "Open candidate 8 in the viewer (replicate 0, the worst sheep.min)"],
      ["#/run/8/1", "Open candidate 8 in the viewer (replicate 1, the worst wolves.min)"],
    ]);
  });

  it("open the first run of a candidate judged by the mean, and say which it is", () => {
    const { aggregate, ...mean } = experimentWith();
    expect(aggregate).toBe("worst");
    expect(madeFrom(mean)).toBe("the mean of 2 replicates");
    expect(shownRuns(mean, RECORDS, CANDIDATE).map(({ which }) => which)).toEqual(["replicate 0"]);
    const single = { ...mean, replicates: 1 };
    expect(madeFrom(single)).toBeUndefined();
    expect(shownRuns(single, RECORDS.slice(0, 1), CANDIDATE)).toEqual([
      { run: RECORDS[0], which: undefined },
    ]);
    expect(shownRuns(mean, RECORDS, CANDIDATE + 1)).toEqual([]);
  });

  it("give the worst replicate before the mean where it judges the candidate", () => {
    const container = drawn(
      createElement(ReplicateTable, {
        experiment: experimentWith(),
        records: RECORDS,
        summary: SUMMARY,
      }),
    );
    expect(container.textContent).toContain("sheep.min: worst, mean, sd, 95% interval");
    expect(container.textContent).toContain("91, 93, 2.828, 80 to 106");
  });

  it("list each run with its link first and the statistics no objective reads on request", () => {
    const container = drawn(
      createElement(RunTable, {
        experiment: experimentWith(),
        links: LINKS,
        records: RECORDS,
        summary: SUMMARY,
      }),
    );
    const headings = (): string[] =>
      [...container.querySelectorAll("th")].map((heading) => heading.textContent);
    expect(headings()).toEqual([
      "Open",
      "Run",
      "Candidate",
      "Replicate",
      "Seed",
      "sheep_reproduction",
      "wolf_reproduction",
      "sheep.min *",
      "wolves.min *",
      ...REPORTED,
    ]);
    act(() => {
      field(container, "Show every statistic").click();
    });
    expect(headings().map((heading) => heading.replace(" *", ""))).toEqual(
      expect.arrayContaining([...observedNames(REPORTED)]),
    );
  });

  it("tell a statistic from a metric of the model's own that has a full stop in its name", () => {
    expect([...statisticsAmong(["sheep", "sheep.min", "flock.min"])]).toEqual(["sheep.min"]);
  });
});
