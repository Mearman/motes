import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { createModelWorld, createSearch } from "@mearman/motes-wasm";
import type { EvaluationRecord, SearchOptions } from "@mearman/motes-wasm";
import { decodeState, deflateCodec, fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";

/** The command line's log of `motes search life --param size=8 --param-range density=0.1:0.6 --searcher random --objective density:max --budget 6 --replicates 2 --seed 3 --ticks 5 --batch-size 2 --base-url https://mearman.github.io/motes/`. */
const CLI_LOG = readFileSync(
  join(import.meta.dirname, "..", "app", "test", "fixtures", "cli", "life.jsonl"),
  "utf8",
);
const CLI_BASE = "https://mearman.github.io/motes/";
/** The same search as the engine's options, run sequentially in Node for comparison. */
const LIFE_SEARCH = {
  batchSize: 2,
  budget: 6,
  model: "life",
  objectives: [{ direction: "maximise", name: "density" }],
  ranges: { density: { max: 0.6, min: 0.1 } },
  replicates: 2,
  searcher: { name: "random" },
  seed: 3,
  ticks: 5,
  values: { size: 8 },
} as const;
/** The searchers the fixtures of the other searchers cover, each over the life experiment with this many runs: `motes search life --param size=8 --param-range density=0.1:0.6 --searcher NAME --objective density:max --budget 16 --replicates 2 --seed 3 --ticks 5 --batch-size 2 --base-url https://mearman.github.io/motes/`. */
const OTHER_SEARCHERS = ["sobol", "annealing", "cmaes", "bayesian"] as const;
const OTHER_BUDGET = "16";
const WORKERS = "3";
const RUN_PREFIX = "#/run/";
/** The life experiment with runs long enough that one worker is still telling them when the page is left: a larger world, more ticks, more candidates. */
const LONG_SEARCH = {
  ...LIFE_SEARCH,
  budget: 24,
  replicates: 1,
  ticks: 1000,
  values: { size: 64 },
} as const;
/** The viewer builds and steps the run before it shows the digest. */
const VIEWER_MS = 30_000;
/** A search of a few hundred ticks per run on a shared CI machine is slow; this only guards against a hang. */
const SEARCH_MS = 120_000;
const NARROW = { height: 900, width: 375 } as const;
const WIDE = { height: 1000, width: 1280 } as const;

/**
 * A search run one batch after another in Node, the log a search on the page must write whatever its workers and interruptions.
 * @param options - The search.
 * @returns Its log.
 */
function sequentialLog(options: SearchOptions): readonly EvaluationRecord[] {
  const search = createSearch(options);
  try {
    while (!search.done) {
      search.runBatch();
    }

    return search.outcome().log;
  } finally {
    search[Symbol.dispose]();
  }
}

/** What of the life experiment differs from the random search's fixture. */
interface LifeSearchOptions {
  /** The engine's name of the searcher. */
  readonly searcher?: string;
  /** The most model runs to spend. */
  readonly budget?: string;
}

/**
 * Sets the life experiment of the command line's fixtures through the form.
 * @param page - The experiment page of a new life experiment.
 * @param options - The searcher and budget where they differ from the random search's fixture.
 */
async function fillLifeSearch(page: Page, options: LifeSearchOptions = {}): Promise<void> {
  const { searcher = "random", budget = "6" } = options;
  const size = page.getByRole("group", { name: "size", exact: true });
  await size.getByLabel("Treatment").selectOption("fix");
  await size.getByLabel("size value").fill("8");
  const density = page.getByRole("group", { name: "density", exact: true });
  await density.getByLabel("Treatment").selectOption("vary");
  await density.getByLabel("density from").fill("0.1");
  await density.getByLabel("density to").fill("0.6");
  const objective = page.getByRole("group", { name: "Objective 1" });
  await objective.getByLabel("Metric").selectOption("density");
  await objective.getByLabel("Direction").selectOption("maximise");
  await page.getByLabel("Searcher").selectOption(searcher);
  await page.getByLabel("Budget").fill(budget);
  await page.getByLabel("Replicates").fill("2");
  await page.getByLabel("Search seed").fill("3");
  await page.getByLabel("Batch size").fill("2");
  await page.getByLabel("Ticks per run").fill("5");
}

test("a search on a real worker pool writes the sequential log, the command line's bytes, and links that open each run", async ({
  page,
}) => {
  test.setTimeout(SEARCH_MS);
  await page.goto("/#/experiments/model/life");
  await fillLifeSearch(page);
  // The address follows the form, so the experiment survives a reload as a link.
  await expect(page).toHaveURL(/#\/experiment\/1\./u);
  await page.reload();
  await expect(page.getByLabel("Search seed")).toHaveValue("3");
  await page.getByLabel("Workers").fill(WORKERS);
  await page.getByRole("button", { name: "Run the search" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Done." })).toBeVisible({
    timeout: SEARCH_MS,
  });

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the log (JSON lines)" }).click();
  const path = await (await downloading).path();
  const written = readFileSync(path, "utf8");
  const base = new URL("/", page.url()).href;
  expect(written.replaceAll(base, CLI_BASE)).toBe(CLI_LOG);
  const rows: unknown[] = written
    .trimEnd()
    .split("\n")
    .map((line): unknown => JSON.parse(line));
  expect(rows).toEqual(
    sequentialLog(LIFE_SEARCH).map((record) => ({
      candidate: record.candidate.id,
      index: record.candidate.id * LIFE_SEARCH.replicates + record.replicate,
      link: expect.any(String),
      metrics: record.metrics,
      parameters: record.candidate.values,
      replicate: record.replicate,
      seed: record.seed,
    })),
  );

  const firstLink = /"link":"(?<link>[^"]+)"/u.exec(CLI_LOG)?.groups?.link;
  if (firstLink === undefined) {
    throw new Error("the command line's log has no link");
  }
  await page.getByRole("link", { name: "Open run 0/0 in the viewer" }).click();
  const { hash } = new URL(firstLink);
  await expect.poll(() => new URL(page.url()).hash).toBe(hash);
  // The viewer must show exactly the run the row records: the world the engine builds in Node from the link's model, values and seed, at its tick.
  const state = await decodeState(hash.slice(RUN_PREFIX.length), deflateCodec, diskTemplates);
  if (state.model.kind !== "id") {
    throw new Error("a row link names a registered model");
  }
  using world = createModelWorld(state.model.id, state.values, state.seed);
  world.run(state.tick);
  await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(state.tick)}`, {
    timeout: VIEWER_MS,
  });
  await expect(page.getByRole("status", { name: "Digest" })).toHaveText(fnv1a64(world.serialise()));
  await expect(page.getByRole("alert")).toHaveCount(0);
});

/**
 * Performs one shard (of two) of the sensitivity analysis through the form and downloads its runs.
 * @param page - The experiment page, filled in.
 * @param index - The shard to perform, from one.
 * @returns The text of the downloaded log.
 */
async function analyseShard(page: Page, index: string): Promise<string> {
  await page.getByLabel("Shard", { exact: true }).fill(index);
  await page.getByLabel("of shards", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Analyse sensitivity" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `Shard ${index} of 2 done` }),
  ).toBeVisible({ timeout: SEARCH_MS });
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the analysis runs (JSON lines)" }).click();

  return readFileSync(await (await downloading).path(), "utf8");
}

test("the shards of a sensitivity analysis, performed one after another and merged, give the indices; a missing shard is refused", async ({
  page,
}) => {
  test.setTimeout(SEARCH_MS);
  await page.goto("/#/experiments/model/life");
  await fillLifeSearch(page);
  await page.getByLabel("Workers").fill(WORKERS);
  const first = await analyseShard(page, "1");
  const second = await analyseShard(page, "2");
  const logs = [first, second];
  const rows = logs.map((log) => log.trimEnd().split("\n").length);
  expect(rows.every((count) => count > 0)).toBe(true);
  expect(logs[0]).not.toBe(logs[1]);
  const files = logs.map((log, position) => ({
    buffer: Buffer.from(log),
    mimeType: "text/plain",
    name: `shard-${String(position + 1)}.jsonl`,
  }));
  // The picker is a button that opens the system's file chooser, as a person picks the logs.
  const incomplete = page.waitForEvent("filechooser");
  await page.getByLabel(/Merge the logs of the analysis/u).click();
  const [only] = files;
  if (only === undefined) {
    throw new Error("a shard was downloaded");
  }
  await (await incomplete).setFiles([only]);
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "mu* (importance)" })).toHaveCount(0);
  const complete = page.waitForEvent("filechooser");
  await page.getByLabel(/Merge the logs of the analysis/u).click();
  await (await complete).setFiles(files);
  await expect(page.getByRole("heading", { name: "mu* (importance)" })).toBeVisible({
    timeout: SEARCH_MS,
  });
});

for (const searcher of OTHER_SEARCHERS) {
  // The work is the random search's, a few runs of a few ticks on a small lattice, so the limit only guards against a hang, as it does for the random search above.
  test(`a ${searcher} search on a real worker pool writes the command line's bytes with a share link on every row`, async ({
    page,
  }) => {
    test.setTimeout(SEARCH_MS);
    await page.goto("/#/experiments/model/life");
    await fillLifeSearch(page, { searcher, budget: OTHER_BUDGET });
    await page.getByLabel("Workers").fill(WORKERS);
    await page.getByRole("button", { name: "Run the search" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Done." })).toBeVisible({
      timeout: SEARCH_MS,
    });

    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download the log (JSON lines)" }).click();
    const path = await (await downloading).path();
    const written = readFileSync(path, "utf8").replaceAll(new URL("/", page.url()).href, CLI_BASE);
    const cliLog = readFileSync(
      join(import.meta.dirname, "..", "app", "test", "fixtures", "cli", `life-${searcher}.jsonl`),
      "utf8",
    );
    expect(written).toBe(cliLog);
    const links = written
      .trimEnd()
      .split("\n")
      .map((line): unknown => JSON.parse(line))
      .map((row) =>
        typeof row === "object" && row !== null && "link" in row ? row.link : undefined,
      );
    expect(links).toHaveLength(Number(OTHER_BUDGET));
    expect(
      links.every((link) => typeof link === "string" && link.startsWith(`${CLI_BASE}#/run/`)),
    ).toBe(true);
    // Every run of the table opens in the viewer through a link of its own.
    await expect(
      page.getByRole("link", { name: /^Open run \d+\/\d+ in the viewer$/u }),
    ).toHaveCount(Number(OTHER_BUDGET));
  });
}

test("a worked example opens filled in and finds the reservoir's lowest safe dam in one click", async ({
  page,
}, testInfo) => {
  test.setTimeout(SEARCH_MS);
  await page.goto("/#/experiments");
  await page
    .getByRole("main")
    .getByRole("link", { name: /Reservoir valley/u })
    .click();
  await page.getByRole("button", { name: "Run the search" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Done." })).toBeVisible({
    timeout: SEARCH_MS,
  });
  await expect(page.getByRole("region", { name: "Best so far" })).toContainText("damHeight 4");
  await page.getByRole("button", { name: "Analyse sensitivity" }).click();
  await expect(page.getByRole("heading", { name: "mu* (importance)" })).toBeVisible({
    timeout: SEARCH_MS,
  });

  const shots = (["light", "dark"] as const).flatMap((scheme) =>
    (
      [
        ["narrow", NARROW],
        ["wide", WIDE],
      ] as const
    ).map(([name, size]) => ({ name, scheme, size })),
  );
  // One after another: each changes the page's size and colour scheme.
  await shots.reduce(async (previous, { name, scheme, size }) => {
    await previous;
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(size);
    const overflow = await page.evaluate<number>(
      "document.documentElement.scrollWidth - document.documentElement.clientWidth",
    );
    expect(overflow, `${name} ${scheme} scrolls sideways`).toBeLessThanOrEqual(0);
    await page.screenshot({
      fullPage: true,
      path: testInfo.outputPath(`experiment-${name}-${scheme}.png`),
    });
  }, Promise.resolve());
});

/** The windows the charts of finished runs are read in: a phone and a desktop. */
const CHART_WINDOWS = [
  { height: 812, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The least size in pixels a chart's label may be drawn at: the size of the smallest text beside the charts. */
const CHART_TEXT_MIN_PX = 12;

/**
 * Checks that every label of the charts on the page is drawn large enough to read, inside its card and clear of the other labels of its chart, on a phone and on a desktop, and leaves the page in the last of those windows.
 * @param page - The experiment page, its charts drawn.
 */
async function expectReadableCharts(page: Page): Promise<void> {
  await CHART_WINDOWS.reduce(async (earlier, window) => {
    await earlier;
    await page.setViewportSize(window);
    // Page script, as text: the checks are compiled without the DOM's types. A chart is redrawn a frame after its card changes width, so the labels are read until they settle.
    await expect
      .poll(
        async () =>
          page.evaluate<readonly string[]>(`
            [...document.querySelectorAll("figure svg[aria-labelledby]")].flatMap((chart) => {
              const card = chart.closest(".mantine-Paper-root").getBoundingClientRect();
              const labels = [...chart.querySelectorAll("text")].map((label) => ({
                box: label.getBoundingClientRect(),
                drawn: Number.parseFloat(getComputedStyle(label).fontSize) * Math.hypot(label.getScreenCTM().a, label.getScreenCTM().b),
                text: label.textContent,
              }));
              if (labels.length === 0) return ["a chart has no labels"];
              const crosses = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
              return labels.flatMap(({ box, drawn, text }, index) => [
                ...(drawn < ${String(CHART_TEXT_MIN_PX)} ? [text + " is drawn at " + drawn.toFixed(1) + " pixels"] : []),
                ...(box.left < card.left || box.right > card.right ? [text + " crosses the edge of its card"] : []),
                ...labels.slice(index + 1).filter((other) => crosses(box, other.box)).map((other) => text + " runs into " + other.text),
              ]);
            })`),
        { message: `chart labels at ${String(window.width)} pixels wide` },
      )
      .toEqual([]);
  }, Promise.resolve());
}

/** The most significant digits a table shows of a number that is not whole. */
const SIGNIFICANT = 4;

/**
 * Expects the table of the parallel coordinates to round the parameters a searcher drew, whose full digits push the other columns out of a phone's view.
 * @param page - The page of a finished experiment that varies a real parameter.
 */
async function expectShortNumbers(page: Page): Promise<void> {
  const card = page.getByRole("figure").filter({
    has: page.getByRole("heading", { name: "Parallel coordinates" }),
  });
  await card.getByRole("button", { name: "The numbers as a table" }).click();
  const cells = card.getByRole("cell");
  await expect(cells.first()).toBeVisible();
  const fractions = (await cells.allTextContents()).filter((text) => /^-?\d*\.\d+$/u.test(text));
  expect(fractions.length).toBeGreaterThan(0);
  expect(
    fractions.filter((text) => Number(text) !== Number(Number(text).toPrecision(SIGNIFICANT))),
  ).toEqual([]);
}

/**
 * Expects each word of the search's command line, such as a flag, to be drawn on one line, on a phone and on a desktop: a flag cut after its dashes reads as the end of the options.
 * @param page - The page of an experiment the command line can run.
 */
async function expectWholeWords(page: Page): Promise<void> {
  await page.getByRole("button", { name: "The same search on the command line" }).click();
  await expect(page.getByText(/^motes search predator-prey /u)).toBeVisible();
  await CHART_WINDOWS.reduce(async (earlier, window) => {
    await earlier;
    await page.setViewportSize(window);
    // Page script, as text: a word is on one line when every rectangle it is laid out in has the same top.
    await expect
      .poll(
        async () =>
          page.evaluate<readonly string[]>(`(() => {
            const command = [...document.querySelectorAll("code, pre")].find((code) => code.textContent.startsWith("motes search"));
            const texts = document.createTreeWalker(command, NodeFilter.SHOW_TEXT);
            const cut = [];
            while (texts.nextNode()) {
              for (const word of texts.currentNode.data.matchAll(/\\S+/gu)) {
                const range = document.createRange();
                range.setStart(texts.currentNode, word.index);
                range.setEnd(texts.currentNode, word.index + word[0].length);
                if (new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1) cut.push(word[0]);
              }
            }
            return cut;
          })()`),
        { message: `words cut at ${String(window.width)} pixels wide` },
      )
      .toEqual([]);
  }, Promise.resolve());
}

test("a predator-prey example draws its Pareto front with links to each member", async ({
  page,
}) => {
  test.setTimeout(SEARCH_MS);
  await page.goto("/#/experiments/example/predator-prey-coexistence");
  await page.getByRole("button", { name: "Run the search" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Done." })).toBeVisible({
    timeout: SEARCH_MS,
  });
  await expect(page.getByRole("group", { name: "Pareto front" })).toBeVisible();
  // The example's question has an answer: some candidates keep both populations alive and form a front, each with a link to its run.
  await expect(page.getByRole("heading", { name: /Pareto front \([1-9]\d*\)/u })).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: /^Open candidate \d+ in the viewer \(replicate \d+, the worst /u })
      .first(),
  ).toBeVisible();
  // The link of each run stays in sight however far its wide table is scrolled.
  const runs = page.getByRole("region", { name: "Every run" });
  const lastColumn = runs.getByRole("columnheader").last();
  await lastColumn.scrollIntoViewIfNeeded();
  await expect(lastColumn).toBeInViewport();
  await expect(page.getByRole("link", { name: "Open run 0/0 in the viewer" })).toBeInViewport();
  await expectReadableCharts(page);
  await expectShortNumbers(page);
  await expectWholeWords(page);
});

test("shard logs that leave a run out are refused with a plain reason", async ({ page }) => {
  await page.goto("/#/experiments/model/life");
  const one =
    '{"index":0,"candidate":0,"replicate":0,"seed":1,"parameters":{"density":0.5},"metrics":{"alive":1.0,"density":0.1},"link":""}\n';
  const three =
    '{"index":2,"candidate":2,"replicate":0,"seed":1,"parameters":{"density":0.5},"metrics":{"alive":1.0,"density":0.1},"link":""}\n';
  // The picker is a button that opens the system's file chooser, as a person picks the logs.
  const chooser = page.waitForEvent("filechooser");
  await page.getByLabel(/Resume from a log/u).click();
  await (
    await chooser
  ).setFiles([
    { buffer: Buffer.from(one), mimeType: "text/plain", name: "shard-1.jsonl" },
    { buffer: Buffer.from(three), mimeType: "text/plain", name: "shard-3.jsonl" },
  ]);
  await expect(
    page.getByRole("alert").filter({ hasText: "The shard logs do not make one complete search" }),
  ).toBeVisible();
});

/**
 * The line that says where the experiment's search is and how many of its runs are finished.
 * @param page - The experiment page.
 * @returns The line.
 */
function searchStatus(page: Page): ReturnType<Page["getByRole"]> {
  return page.getByRole("status").filter({ hasText: /runs finished/u });
}

test("going back from a run opened from the results shows the experiment with its results and its analysis", async ({
  page,
}) => {
  test.setTimeout(SEARCH_MS);
  await page.goto("/#/experiments/example/sandpile-threshold");
  await page.getByRole("button", { name: "Run the search" }).click();
  await expect(searchStatus(page)).toHaveText(/^Done\./u, { timeout: SEARCH_MS });
  await page.getByRole("button", { name: "Analyse sensitivity" }).click();
  const importance = page.getByRole("heading", { name: "mu* (importance)" });
  await expect(importance).toBeVisible({ timeout: SEARCH_MS });
  // The results are a page or more below the controls on a phone, so the controls lead to them.
  await page.getByRole("button", { name: "See the results" }).click();
  const results = page.getByRole("heading", { exact: true, name: "Results" });
  await expect(results).toBeFocused();
  const [heading, area] = [await results.boundingBox(), await page.getByRole("main").boundingBox()];
  if (heading === null || area === null) {
    throw new Error("the results are not laid out");
  }
  expect(heading.y - area.y).toBeLessThan(area.height / 2);
  const told = await searchStatus(page).innerText();
  const rows = await page
    .getByRole("region", { name: "Every run" })
    .getByRole("row")
    .allTextContents();

  await page.getByRole("link", { name: "Open run 3/0 in the viewer" }).click();
  await expect(page.getByTestId("metrics")).toContainText("Tick 200", { timeout: VIEWER_MS });
  await page.goBack();
  await expect(searchStatus(page)).toHaveText(told);
  await expect(page.getByRole("region", { name: "Every run" }).getByRole("row")).toHaveText(rows);
  await expect(importance).toBeVisible();
  await expectReadableCharts(page);
});

test("a search left paused or running carries on when its page is gone back to, and writes the uninterrupted search's log", async ({
  page,
}) => {
  test.setTimeout(SEARCH_MS);
  await page.goto("/#/experiments/model/life");
  await fillLifeSearch(page, { budget: String(LONG_SEARCH.budget) });
  await page.getByRole("group", { name: "size", exact: true }).getByLabel("size value").fill("64");
  await page.getByLabel("Replicates").fill(String(LONG_SEARCH.replicates));
  await page.getByLabel("Ticks per run").fill(String(LONG_SEARCH.ticks));
  await page.getByLabel("Workers").fill("1");
  await page.getByRole("button", { name: "Run the search" }).click();
  // Paused, no new run starts, so the search is certainly not done when the page is left.
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(searchStatus(page)).toHaveText(/^Paused/u);
  const leave = async (): Promise<void> => {
    await page.getByRole("link", { name: "Open the model on its own" }).click();
    await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: VIEWER_MS });
    await page.goBack();
  };
  await leave();
  await expect(searchStatus(page)).toHaveText(
    new RegExp(`^Paused.* of ${String(LONG_SEARCH.budget)} runs finished`, "u"),
  );
  // Left again while it runs: it carries on from the runs it had told.
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await leave();
  await expect(searchStatus(page)).toHaveText(
    `Done. ${String(LONG_SEARCH.budget)} of ${String(LONG_SEARCH.budget)} runs finished.`,
    { timeout: SEARCH_MS },
  );

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the log (JSON lines)" }).click();
  const written = readFileSync(await (await downloading).path(), "utf8");
  expect(
    written
      .trimEnd()
      .split("\n")
      .map((line): unknown => JSON.parse(line)),
  ).toEqual(
    sequentialLog(LONG_SEARCH).map((record) => ({
      candidate: record.candidate.id,
      index: record.candidate.id,
      link: expect.any(String),
      metrics: record.metrics,
      parameters: record.candidate.values,
      replicate: record.replicate,
      seed: record.seed,
    })),
  );
});
