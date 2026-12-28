import { createSearch, listModels, observedNames } from "@mearman/motes-wasm";
import type { CandidateSummary, ParameterSpec } from "@mearman/motes-wasm";
import { describe, expect, it } from "vitest";
import {
  bestCandidate,
  convergence,
  formatNumber,
  formatValue,
  paretoPlane,
  placeLabels,
  positionOnAxis,
  sensitivityBars,
} from "../src/experiments/chart-data.ts";
import {
  canonicalJson,
  decodeExperiment,
  encodeExperiment,
  ExperimentLinkError,
  parseSearcher,
} from "../src/experiments/codec.ts";
import { commandLine, defaultExperiment, listed, problems } from "../src/experiments/experiment.ts";
import type { CommandLine, Experiment } from "../src/experiments/experiment.ts";
import { libraryTarget } from "../src/experiments/target.ts";
import { librarySearch } from "./support/library-experiments.ts";
import { byteOrder } from "../src/experiments/log-files.ts";
import { PRESETS } from "../src/experiments/presets.ts";
import { displayDouble, jsonDouble } from "../src/experiments/rust-format.ts";
import cases from "./fixtures/cli/rust-format-cases.json" with { type: "json" };
import { budgetFor } from "../../test/support/test-budget.ts";

const [PRESET] = PRESETS;
/** The app's address, which a command writes its links with. */
const APP = "https://example.com/motes/";
const TWO_REPLICATES = 2;
const LOG_SPEC: ParameterSpec = { kind: "real", max: 100, min: 1, scale: "log" };
const TEN = 10;
const HALF = 0.5;
const PRECISION = 12;
const TWO = 2;
const THREE = 3;
const HUNDRED = 100;
/** The characters left of the payload of a link that lost its end: whole groups of four, so the base64url still reads and the compressed data does not. */
const CUT_LINK = 40;
/** What a damaged experiment link says. */
const DAMAGED_LINK = "The experiment link is not valid: it is cut short or damaged.";

/** Rebuilds plain data with every object's keys in reverse order. */
function reversedKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reversedKeys);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .toReversed()
        .map(([key, entry]) => [key, reversedKeys(entry)]),
    );
  }

  return value;
}

/** How a test candidate differs from a feasible one on the Pareto front. */
interface Standing {
  readonly rank?: number;
  readonly feasible?: boolean;
}

function candidate(
  id: number,
  objectives: readonly number[],
  standing: Standing = {},
): CandidateSummary {
  const { feasible = true, rank = 0 } = standing;

  return {
    candidate: { id, values: { x: id } },
    feasible,
    metrics: {},
    objectives,
    rank,
    replicates: {},
  };
}

const INFEASIBLE: Standing = { feasible: false };

/** A small experiment with no bound, built from the first preset. */
const LIFE_LIKE = (() => {
  const [first] = PRESETS;
  if (first === undefined) {
    throw new Error("no presets");
  }

  return { ...first.experiment, objectives: [{ direction: "minimise" as const, name: "x" }] };
})();

function commandOf(experiment: Experiment): CommandLine {
  const line = commandLine(experiment, APP);
  if (line === undefined) {
    throw new Error("the experiment has no command");
  }

  return line;
}

describe("numbers as the command line spells them", () => {
  it.each(cases)("spells $input as serde_json and Display do", ({ display, input, json }) => {
    expect(jsonDouble(Number(input))).toBe(json);
    expect(displayDouble(Number(input))).toBe(display);
  });

  it("refuses a number a log cannot hold", () => {
    expect(() => jsonDouble(Number.NaN)).toThrow(RangeError);
    expect(() => displayDouble(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it("orders names by their UTF-8 bytes, beyond the basic plane too", () => {
    expect(["b", "a", "\u{1F600}", "！"].toSorted(byteOrder)).toEqual([
      "a",
      "b",
      "！",
      "\u{1F600}",
    ]);
  });
});

describe("experiment links", () => {
  it.each(PRESETS.map((preset) => [preset.id, preset] as const))(
    "round-trips the %s preset",
    async (_, preset) => {
      const text = await encodeExperiment(preset.experiment);
      expect(text.startsWith("1.")).toBe(true);
      expect(await decodeExperiment(text)).toEqual(preset.experiment);
    },
  );

  it("writes the same link for the same experiment whatever its keys' order", () => {
    if (PRESET === undefined) {
      throw new Error("no presets");
    }
    const reordered = reversedKeys(PRESET.experiment);
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(PRESET.experiment));
    expect(canonicalJson(reordered)).toBe(canonicalJson(PRESET.experiment));
  });

  it("refuses a link of another format, a broken payload and a missing field, naming the problem", async () => {
    await expect(decodeExperiment("2.AAAA")).rejects.toThrow(/format 2/u);
    await expect(decodeExperiment("1.%%%")).rejects.toThrow(DAMAGED_LINK);
    await expect(decodeExperiment("1")).rejects.toThrow(ExperimentLinkError);
    expect(() => parseSearcher({ name: "hill-climbing" })).toThrow(/no searcher hill-climbing/u);
  });

  it("says a link that lost its end is cut short, in the app's own words", async () => {
    if (PRESET === undefined) {
      throw new Error("no presets");
    }
    const text = await encodeExperiment(PRESET.experiment);
    await expect(decodeExperiment(text.slice(0, "1.".length + CUT_LINK))).rejects.toThrow(
      DAMAGED_LINK,
    );
  });
});

/** What building the default experiment of one registered model costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_MODEL = 5;

describe("experiments", () => {
  it(
    "are valid searches for every registered model at their defaults",
    { timeout: budgetFor(listModels().length, MS_PER_MODEL) },
    () => {
      for (const model of listModels()) {
        const experiment = defaultExperiment(libraryTarget(model.id), ["placeholder"]);
        if (Object.keys(experiment.ranges).length > 0) {
          expect(Object.keys(experiment.ranges).every((name) => name in model.parameters)).toBe(
            true,
          );
        }
      }
    },
  );

  it("ship presets the engine accepts", () => {
    for (const preset of PRESETS) {
      const reported = libraryTarget(preset.experiment.model).metrics(preset.experiment.values);
      const metrics = preset.experiment.observe === undefined ? reported : observedNames(reported);
      expect(problems(preset.experiment, metrics)).toEqual([]);
      const search = createSearch(librarySearch(preset.experiment));
      expect(search.done).toBe(false);
      search[Symbol.dispose]();
    }
  });

  it("give the motes search command and name what it cannot express", () => {
    for (const preset of PRESETS) {
      const { command, unsupported } = commandOf(preset.experiment);
      expect(command.startsWith(`motes search ${preset.experiment.model} --searcher `)).toBe(true);
      expect(unsupported).toEqual([]);
      for (const { bound, name } of preset.experiment.objectives) {
        expect(command.includes(` --bound ${name}=${String(bound)}`)).toBe(bound !== undefined);
      }
      const { aggregate, observe } = preset.experiment;
      expect(command.includes(" --observe ")).toBe(observe !== undefined);
      expect(command.includes(" --aggregate ")).toBe(aggregate !== undefined);
      // The rows' links start with the app's address, as those of the page's download do.
      expect(command.endsWith(` --base-url ${APP}`)).toBe(true);
    }
    const lasting = commandOf({
      ...LIFE_LIKE,
      aggregate: "worst",
      observe: { every: TEN, from: HUNDRED },
    });
    expect(lasting.command).toContain("--observe 100:10 --aggregate worst");
    expect(lasting.unsupported).toEqual([]);
    const genetic = commandOf({
      ...LIFE_LIKE,
      searcher: { eliteCount: 1, name: "genetic", populationSize: TEN },
    });
    expect(genetic.command).toContain(`--population ${String(TEN)}`);
    expect(genetic.unsupported).toEqual(["the searcher setting eliteCount"]);
  });

  it("keep when they observe their runs and how they judge the replicates in their links, and links without either", async () => {
    if (PRESET === undefined) {
      throw new Error("no presets");
    }
    const { aggregate, observe, ...experiment } = PRESET.experiment;
    expect([aggregate, observe]).not.toContain(undefined);
    const observed = {
      ...experiment,
      aggregate: "worst",
      observe: { every: 5, from: 30 },
    } as const;
    expect(await decodeExperiment(await encodeExperiment(observed))).toEqual(observed);
    expect(canonicalJson(experiment)).not.toMatch(/observe|aggregate/u);
    const search = createSearch(librarySearch(observed));
    expect(search.done).toBe(false);
    search[Symbol.dispose]();
  });

  it("list what the command line has no flag for as a sentence does", () => {
    const [first, second, third] = ["the bound on sheep", "the bound on wolves", "the shard"];
    expect(listed([first])).toBe("the bound on sheep");
    expect(listed([first, second])).toBe("the bound on sheep and the bound on wolves");
    expect(listed([first, second, third])).toBe(
      "the bound on sheep, the bound on wolves and the shard",
    );
  });

  it("name what the command line would refuse", () => {
    if (PRESET === undefined) {
      throw new Error("no presets");
    }
    const bad = {
      ...PRESET.experiment,
      budget: 1,
      objectives: [PRESET.experiment.objectives[0], PRESET.experiment.objectives[0]].flatMap(
        (objective) => (objective === undefined ? [] : [objective]),
      ),
      ranges: {},
      replicates: TWO_REPLICATES,
      searcher: { name: "cmaes" as const },
    };
    const plain = libraryTarget(PRESET.experiment.model).metrics(PRESET.experiment.values);
    const reported = observedNames(plain);
    expect(problems(bad, reported)).toEqual([
      "Vary at least one parameter.",
      "This searcher optimises one objective, but 2 are chosen.",
      "An objective appears twice.",
      "A budget of 1 cannot pay for one candidate of 2 replicates.",
    ]);
    const { sensitivity, ticks } = PRESET.experiment;
    const unread = {
      ...PRESET.experiment,
      observe: { every: 0, from: ticks + 1 },
      sensitivity: { ...sensitivity, metric: "wolves.least" },
    };
    expect(problems(unread, reported)).toEqual([
      "The runs report no wolves.least: choose another metric, or observe the runs for its statistics.",
      "Leave at least 1 tick between samples.",
      `A run of ${String(ticks)} ticks cannot be observed from tick ${String(ticks + 1)}.`,
    ]);
    // One sample has no spread, drift or crossings, which would read as a metric that stands still.
    const once = { ...PRESET.experiment, observe: { every: 5, from: ticks } };
    expect(problems(once, reported)).toEqual([
      `A run of ${String(ticks)} ticks is sampled only once, at tick ${String(ticks)}, and a statistic needs 2 samples or more: start earlier or leave fewer ticks between samples.`,
    ]);
    // The worst of one run is its mean, so choosing it would change nothing.
    const single = { ...PRESET.experiment, replicates: 1 };
    expect(problems({ ...single, aggregate: "mean" }, reported)).toEqual([]);
    expect(problems({ ...single, aggregate: "worst" }, reported)).toEqual([
      "One replicate is both the worst and the mean: run 2 replicates or more, or judge by the mean.",
    ]);
    // A statistic is asked for of runs that are not observed.
    const { observe, ...unobserved } = PRESET.experiment;
    expect(observe).toBeDefined();
    expect(problems(unobserved, plain)).toEqual([
      "The runs report no sheep.min and wolves.min: choose another metric, or observe the runs for its statistics.",
    ]);
  });
});

describe("chart data", () => {
  const minimise = { direction: "minimise", name: "cost" } as const;
  const maximise = { direction: "maximise", name: "yield" } as const;

  it("traces the best feasible objective against the runs spent, in the metric's units", () => {
    const candidates = [
      candidate(0, [THREE]),
      candidate(1, [1], INFEASIBLE),
      candidate(2, [2]),
      candidate(THREE, [TEN]),
    ];
    expect(convergence(candidates, minimise, TWO_REPLICATES)).toEqual([
      { x: 2, y: THREE },
      { x: 6, y: 2 },
      { x: 8, y: 2 },
    ]);
    expect(convergence([candidate(0, [-TEN])], maximise, 1)).toEqual([{ x: 1, y: TEN }]);
    expect(bestCandidate(candidates)?.candidate.id).toBe(2);
    expect(bestCandidate([candidate(0, [1], INFEASIBLE)])).toBeUndefined();
  });

  it("places a log-scaled parameter by its logarithm and a choice by its position", () => {
    expect(positionOnAxis(LOG_SPEC, TEN)).toBeCloseTo(HALF, PRECISION);
    expect(positionOnAxis({ kind: "real", max: HUNDRED, min: 0 }, TEN)).toBeCloseTo(
      TEN / HUNDRED,
      PRECISION,
    );
    expect(positionOnAxis({ choices: ["a", "b", "c"], kind: "choice" }, "b")).toBe(HALF);
  });

  it("lays the feasible candidates in an objective plane with the front traced in order", () => {
    const plane = paretoPlane(
      [
        candidate(0, [2, -1]),
        candidate(1, [1, -TWO]),
        candidate(2, [THREE, -THREE], { rank: 1 }),
        candidate(THREE, [0, 0], INFEASIBLE),
      ],
      [minimise, maximise],
      [0, 1],
    );
    expect(plane.points.map((point) => point.id)).toEqual([0, 1, 2]);
    expect(plane.front.map((point) => [point.x, point.y])).toEqual([
      [1, 2],
      [2, 1],
    ]);
  });

  it("gives Morris mu* and sigma, and Sobol indices with their intervals", () => {
    const morris = sensitivityBars({
      method: "morris",
      parameters: { a: { effects: [], mu: 1, muStar: 2, sigma: THREE } },
    });
    expect(morris.map((group) => group.bars.map((bar) => bar.value))).toEqual([[2], [THREE]]);
    const sobol = sensitivityBars({
      method: "sobol",
      parameters: {
        a: { firstOrder: { interval: [0, 1], value: HALF }, total: { interval: [0, 1], value: 1 } },
      },
      variance: 1,
    });
    expect(sobol[0]?.bars[0]?.interval).toEqual([0, 1]);
  });

  it("moves labels in from the edges and gives one that would touch another the next row", () => {
    const text = "abcd";
    const places = placeLabels(
      [
        { at: 0, text },
        { at: TEN, text },
        { at: HUNDRED, text },
      ],
      HUNDRED,
      TEN,
    );
    // Each label is 40 wide: the first and last are held inside the drawing, and the second would lie over the first.
    expect(places).toEqual([
      { centre: 20, row: 0 },
      { centre: 20, row: 1 },
      { centre: 80, row: 0 },
    ]);
  });

  it("labels numbers briefly", () => {
    expect(formatNumber(TEN)).toBe("10");
    expect(formatNumber(1 / THREE)).toBe("0.3333");
    expect(formatNumber(Number.NaN)).toBe("-");
    expect(formatValue(1 / THREE)).toBe("0.3333");
    expect(formatValue("torus")).toBe("torus");
    expect(formatValue(undefined)).toBe("-");
  });
});
