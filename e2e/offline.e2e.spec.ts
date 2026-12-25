import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { createModelWorld, createSearch, listModels } from "@mearman/motes-wasm";
import type { EvaluationRecord } from "@mearman/motes-wasm";
import { NEVER_CACHED } from "../app/offline-assets.ts";
import { PYODIDE_DIRECTORY, PYTHON_CACHE_PREFIX } from "../app/src/offline/paths.ts";
import { parseRoute } from "../app/src/route.ts";
import type { Route } from "../app/src/route.ts";
import { build as buildLife } from "../examples/typescript/model/life.ts";
import { checkDocument, printTypeScript } from "../src/document/index.ts";
import type { MotesDocument } from "../src/document/index.ts";
import {
  base64urlDecode,
  defaultCamera,
  deflateCodec,
  encodeState,
  ENGINE_MAJOR_VERSION,
  fnv1a64,
  utf8Decode,
} from "../src/web/index.ts";
import { diskTemplates, TEMPLATES } from "../test/support/documents.ts";
import { runPrinted } from "../test/support/printed-corpus.ts";
import { EDIT_COMMENT, editedTemplateBy, RENAMED_SUFFIX } from "../test/support/template-edits.ts";
import type { ModelReference, ViewerState } from "../src/web/index.ts";
import {
  CODE_HEADINGS,
  CODE_SEED,
  CODE_TICKS,
  codeLink,
  ownExperimentLink,
  RUN_PREFIX,
} from "./support/code-links.ts";
import type { CODE_SOURCES } from "./support/code-links.ts";
import {
  cachedRequests,
  controlled,
  cutNetwork,
  offlineReady,
  precacheManifest,
  READY_MS,
  unloadable,
  watchFaults,
} from "./support/offline.ts";
import { pageTo, showOnly, showView, typeProblems, viewFrame } from "./support/views.ts";
import type { FaultWatch } from "./support/offline.ts";
import { serveBuild } from "./support/static-server.ts";
import type { BuildServer } from "./support/static-server.ts";

/** The deployed site to check instead of a local build, at the address Pages serves it from (the Pages API's `html_url`, not an address that redirects there, whose target would count as another origin); CI sets it after each Pages deployment. */
const DEPLOYED = process.env.MOTES_DEPLOYED_URL;
/** The app's build, which the configuration's web server writes before any spec runs. */
const DIST = join(import.meta.dirname, "..", "app", "dist");
/** The models opened offline: a plane, a three- and a four-dimensional lattice, agents in continuous space, and the planet. */
const MODELS = ["life", "life-cubic", "life-hypercubic", "flocking", "planet"];
const SEED = 7;
const PYTHON_TICKS = 25;
/** The ticks the system must pass before it is paused: enough to show it ran. */
const MIN_TICKS = 5;
const TICK_PATTERN = /Tick (?<tick>\d+)/u;
/** A worked example whose search is small: nine runs of one valley. */
const PRESET = "reservoir-dam-height";
/** The worked examples the app ships. */
const PRESETS = join(import.meta.dirname, "..", "app", "src", "experiments", "presets.json");
/** The worked example's search as the engine's options, which the shipped example is checked against so the two never drift. */
const PRESET_SEARCH = {
  batchSize: 8,
  budget: 9,
  model: "reservoir-valley",
  objectives: [{ direction: "minimise", name: "floodedArea" }],
  ranges: { damHeight: { max: 8, min: 0 } },
  replicates: 1,
  searcher: { name: "grid" },
  seed: 7,
  shard: { count: 1, index: 1 },
  ticks: 400,
  values: { rain: 0.01, size: 16 },
} as const;
const VIEW_MS = 60_000;
/** The tick a link to a registered or an edited model holds. */
const RUN_TICKS = 3;
/** The setup salt the edited link gives the Game of Life, which seeds its first state differently from its template's, and the same salt as the TypeScript view prints it. */
const EDITED_SALT = 4242;
const PRINTED_EDITED_SALT = "0x1092";
/** The edits of the template of heavens-river, the largest of the library's documents, which its link carries relative to the template: a changed number (its setup's salt), a renamed variable and a comment (`test/support/template-edits.ts`). */
const HEAVENS_EDITS = ["a changed number", "a renamed variable", "a comment"];
/** The view a link to a registered or an edited model holds: the plane's first layer. */
const LINK_VIEW: ViewerState["view"] = {
  axes: [0, 1],
  cells: true,
  fixed: [0, 0],
  hiddenAgents: [],
  layer: 0,
};
/** The radix the TypeScript view prints a setup salt in. */
const HEX = 16;
/** The payload's `d` of a link relative to its template. */
const TEMPLATE_RELATIVE_FORM = 2;
/** The parameter of heavens-river that names the segment of its ring the view opens on. */
const HEAVENS_FOCUS_PARAMETER = "focusSegment";
/** The view of a link to heavens-river but for its `fixed` coordinates: the view the app writes into the address when it opens the model, the orbital scene with the TypeScript view shown. */
const HEAVENS_VIEW: Omit<ViewerState["view"], "fixed"> = {
  axes: [0, 1],
  cells: true,
  hiddenAgents: [],
  layer: 0,
  panes: "t",
  world: { axes: [0, 1, 2], camera: defaultCamera("orbital"), clip: undefined, mode: "orbital" },
};
/** A fragment the router reads as no page of the app. */
const UNKNOWN_HASH = "#/no-such-page";
/** A model the library does not have, which the model route answers with a message. */
const UNKNOWN_MODEL = "no-such-model";
const DIGEST = /^[0-9a-f]{16}$/u;
/** The files of the Python runtime the cache holds after one visit: Pyodide's, and the motes wheel. */
const PYTHON_RUNTIME_FILES = [
  /\/pyodide-lock\.json$/u,
  /\/pyodide\.asm\.mjs$/u,
  /\/pyodide\.asm\.wasm$/u,
  /\/python_stdlib\.zip$/u,
  /\/motes-[^/]+\.whl$/u,
];
/** What the precache holds beside the scripts and styles: the engine's WebAssembly, the palette worker, the shell and its icons, and Blockly's media. */
const PRECACHED_KINDS: Readonly<Record<string, RegExp>> = {
  "the engine's WebAssembly": /^assets\/motes_wasm_bg-[\w-]+\.wasm$/u,
  "the palette worker": /^assets\/palette\.worker-[\w-]+\.js$/u,
  "the shell": /^index\.html$/u,
  "the web app manifest": /^manifest\.webmanifest$/u,
  "the favicon": /^favicon\.ico$/u,
  "the app icon": /^icon\.svg$/u,
  "Blockly's media": /^blockly-media\/sprites\.svg$/u,
};

/**
 * The icons a web app manifest names.
 * @param manifest - The manifest, parsed.
 * @returns The icons' paths.
 * @throws Error when it names none, which would leave the app without an icon to install with.
 */
function iconsOf(manifest: unknown): string[] {
  const icons =
    typeof manifest === "object" && manifest !== null && "icons" in manifest
      ? manifest.icons
      : undefined;
  const sources = Array.isArray(icons)
    ? icons.flatMap((icon: unknown) =>
        typeof icon === "object" && icon !== null && "src" in icon && typeof icon.src === "string"
          ? [icon.src]
          : [],
      )
    : [];
  if (sources.length === 0) {
    throw new Error("the web app manifest names no icons");
  }

  return sources;
}

/**
 * The digest of a registered model's snapshot after a run in the engine in Node, which the page must reproduce in the browser's engine or in Pyodide.
 * @param id - The model.
 * @param seed - The world's seed.
 * @param ticks - The ticks run from the start.
 * @returns The digest.
 */
function registeredDigest(id: string, seed: number, ticks: number): string {
  using world = createModelWorld(id, {}, seed);
  world.run(ticks);

  return fnv1a64(world.serialise());
}

/**
 * The title the library gives a model.
 * @param id - The model.
 * @returns The title.
 * @throws Error when the library has no such model.
 */
function titleOf(id: string): string {
  const title = listModels().find((model) => model.id === id)?.title;
  if (title === undefined) {
    throw new Error(`no model ${id}`);
  }

  return title;
}

/**
 * The Game of Life's template document with its setup salt changed, as an edit in any of the editor's views makes it.
 * @returns The edited document.
 * @throws Error when the template or the edit is not a valid document.
 */
function editedLife(): MotesDocument {
  const template = checkDocument(
    JSON.parse(
      readFileSync(
        join(import.meta.dirname, "..", "src", "models", "documents", "life.json"),
        "utf8",
      ),
    ),
  );
  if (!template.ok) {
    throw new Error(JSON.stringify(template.diagnostics));
  }
  const edited = checkDocument({
    ...template.document,
    setup: { ...template.document.setup, salt: EDITED_SALT },
  });
  if (!edited.ok) {
    throw new Error(JSON.stringify(edited.diagnostics));
  }

  return edited.document;
}

/** The link of heavens-river as edited, with what its page must show: the digest of the world the same document builds in Node, and the lines of the TypeScript view that hold the edits. */
interface EditedHeavensRiver {
  /** The digest of the snapshot after the link's ticks, from the document run in Node. */
  readonly digest: string;
  /** The link's fragment, which is relative to the template. */
  readonly hash: string;
  /** Text of the lines of the printed program that the edits add, each found on exactly one line of it. */
  readonly lines: readonly string[];
}

/**
 * Text of the lines a document's printed TypeScript has and its template's does not, each of which appears on one line of the printed program: the line of a changed number, of a renamed variable and of a comment.
 * @param template - The template.
 * @param edited - The edited document.
 * @returns The lines, trimmed, in program order.
 * @throws Error when the edits add no line of one of those kinds.
 */
function addedLines(template: MotesDocument, edited: MotesDocument): readonly string[] {
  const printed = printTypeScript(edited).text.split("\n");
  const unused = new Map<string, number>();
  for (const line of printTypeScript(template).text.split("\n")) {
    unused.set(line, (unused.get(line) ?? 0) + 1);
  }
  const added = printed.filter((line) => {
    const remaining = unused.get(line) ?? 0;
    unused.set(line, remaining - 1);

    return remaining <= 0;
  });
  const once = (text: string): boolean =>
    printed.filter((line) => line.includes(text)).length === 1;
  const wanted = [
    `// ${EDIT_COMMENT}`,
    `.setup(0x${edited.setup.salt.toString(HEX)}`,
    // The first line that names the renamed variable, among those found once.
    added.map((line) => line.trim()).find((line) => line.includes(RENAMED_SUFFIX) && once(line)),
  ];
  const lines = wanted.filter((text): text is string => text !== undefined && once(text));
  if (lines.length !== wanted.length) {
    throw new Error(
      `the edits of heavens-river add no line for each of: ${JSON.stringify(wanted)}`,
    );
  }

  return lines;
}

/**
 * The template of heavens-river put through the edits, as a link would carry it, and what the link must show.
 * @param outputDirectory - A directory to write the program the document prints as in.
 * @returns The link's fragment and what the page must show.
 * @throws Error when the template or the edits are not a valid document.
 */
async function editedHeavensRiver(outputDirectory: string): Promise<EditedHeavensRiver> {
  const raw: unknown = JSON.parse(readFileSync(join(TEMPLATES, "heavens-river.json"), "utf8"));
  const template = checkDocument(raw);
  if (!template.ok) {
    throw new Error(JSON.stringify(template.diagnostics));
  }
  const edited = editedTemplateBy(raw, HEAVENS_EDITS);
  // The app opens the model on the segment its parameter defaults to, the first of the view's fixed coordinates.
  const focus = template.document.params.find(
    (parameter) => parameter.id === HEAVENS_FOCUS_PARAMETER,
  )?.def;
  if (typeof focus !== "number") {
    throw new TypeError(`heavens-river has no numeric ${HEAVENS_FOCUS_PARAMETER} parameter`);
  }
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { document: edited, id: "heavens-river", kind: "document" },
    seed: SEED,
    tick: RUN_TICKS,
    values: {},
    view: { ...HEAVENS_VIEW, fixed: [focus, 0, 0] },
  };
  const world = await runPrinted(edited, "heavens-river", outputDirectory, {
    seed: SEED,
    ticks: RUN_TICKS,
  });
  // The edit changes the world, so a page that ignored it and ran the library's model would not pass.
  expect(world.digest).not.toBe(registeredDigest("heavens-river", SEED, RUN_TICKS));
  const hash = `${RUN_PREFIX}${await encodeState(state, deflateCodec, diskTemplates)}`;
  // The link holds the edit relative to the template (the whole document is longer than a link holds), the form the check is for.
  const [, payload] = hash.slice(RUN_PREFIX.length).split(".");
  expect(JSON.parse(utf8Decode(base64urlDecode(payload ?? "")))).toMatchObject({
    d: TEMPLATE_RELATIVE_FORM,
    m: "heavens-river",
  });

  return { digest: world.digest, hash, lines: addedLines(template.document, edited) };
}

/**
 * The fragment of a link that holds the Game of Life at a tick, as the library has it or as edited.
 * @param model - The model the link names.
 * @returns The fragment, starting with `#`.
 */
async function runLink(model: Exclude<ModelReference, { kind: "source" }>): Promise<string> {
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model,
    seed: SEED,
    tick: RUN_TICKS,
    values: {},
    view: LINK_VIEW,
  };

  return `#/run/${await encodeState(state, deflateCodec, diskTemplates)}`;
}

/**
 * The digest of the world the Game of Life written as code builds in Node from the same source and seed its link holds, after the link's ticks.
 * @returns The digest of its snapshot.
 */
function typescriptDigest(): string {
  using world = buildLife(CODE_SEED);
  world.run(CODE_TICKS);

  return fnv1a64(world.serialise());
}

/**
 * The rows of the worked example's log, from its search run in order in Node.
 * @returns The rows the app's download must hold, each link matched by any text.
 */
function presetRows(): unknown[] {
  const shipped: unknown = JSON.parse(readFileSync(PRESETS, "utf8"));
  expect(shipped).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ experiment: expect.objectContaining(PRESET_SEARCH), id: PRESET }),
    ]),
  );
  const search = createSearch(PRESET_SEARCH);
  const log: readonly EvaluationRecord[] = (() => {
    try {
      while (!search.done) {
        search.runBatch();
      }

      return search.outcome().log;
    } finally {
      search[Symbol.dispose]();
    }
  })();

  return log.map((record) => ({
    candidate: record.candidate.id,
    index: record.candidate.id * PRESET_SEARCH.replicates + record.replicate,
    link: expect.any(String),
    metrics: record.metrics,
    parameters: record.candidate.values,
    replicate: record.replicate,
    seed: record.seed,
  }));
}

/**
 * Opens an address in a new document, so it is loaded from the service worker's caches and not from the page already open. The page open before is left by way of a blank page, so the loads it still has in flight are cancelled by that departure, which the fault watch counts as the page moving on, and the new document's load cancels nothing of the old one's.
 * @param page - The page.
 * @param watch - The fault watch, which leaves the old document.
 * @param hash - The route.
 */
async function openFresh(page: Page, watch: FaultWatch, hash: string): Promise<void> {
  const url = new URL(hash, page.url()).href;
  await watch.leave();
  await page.goto(url);
  expect(await controlled(page)).toBe(true);
}

/**
 * Checks an opened model draws, and steps it once.
 * @param page - The model's page.
 * @param id - The model.
 */
async function stepModel(page: Page, id: string): Promise<void> {
  await expect(page.getByRole("heading", { name: titleOf(id), exact: true })).toBeVisible({
    timeout: VIEW_MS,
  });
  await expect(page.getByTestId("metrics")).toContainText("Tick 0", { timeout: VIEW_MS });
  // The world (a slice, or a box or globe where the browser draws one) shows once the runner has drawn its first frame, and a step sent before then is not taken.
  await expect(
    page.getByRole("img", { name: / at tick \d+$/u }).or(page.getByTestId("world-canvas")),
  ).toBeVisible({ timeout: VIEW_MS });
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Step" })
    .click();
  await expect(page.getByTestId("metrics")).toContainText("Tick 1");
}

/**
 * Shows the model's document in one view of the editor alone and checks it is drawn and reads without a finding: the blocks on the workspace, or the code's text.
 * @param page - The model's page.
 * @param view - The view.
 */
async function showSource(page: Page, view: "Blocks" | "Python" | "TypeScript"): Promise<void> {
  await showOnly(page, view);
  await expect(viewFrame(page, view).locator(".cm-lintRange-error")).toHaveCount(0);
}

/** A link opened in a fresh document with the network cut, and what it must show there. */
interface OfflineLink {
  /** What the step that opens it is called. */
  readonly name: string;
  /**
   * The link's fragment, read as the link is opened, since an experiment's is the one the app wrote for a link opened before it.
   * @returns The fragment, empty or starting with `#`.
   */
  readonly hash: () => string;
  /**
   * Checks the page shows what the link holds.
   * @param page - The page, opened at the link.
   */
  readonly check: (page: Page) => Promise<void>;
}

/** The fragments of the links that hold a state, which are made with the library's encoder in Node, as a link made elsewhere would be. */
interface StateLinks {
  readonly code: Readonly<Record<keyof typeof CODE_SOURCES, string>>;
  readonly edited: string;
  /** New experiments on the code, by its language. */
  readonly experiments: Readonly<Record<keyof typeof CODE_SOURCES, string>>;
  readonly heavens: EditedHeavensRiver;
  readonly registered: string;
}

/**
 * A link whose fragment is known before the visit.
 * @param name - What the step that opens it is called.
 * @param hash - The fragment.
 * @param check - What the page must show.
 * @returns The link.
 */
function link(name: string, hash: string, check: (page: Page) => Promise<void>): OfflineLink {
  return { check, hash: () => hash, name };
}

/**
 * Checks a page shows a heading of the first level.
 * @param page - The page.
 * @param name - The heading's text.
 */
async function headed(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { exact: true, level: 1, name })).toBeVisible({
    timeout: VIEW_MS,
  });
}

/**
 * Checks a page shows the snapshot digest of its world once it is built.
 * @param page - The model's page.
 * @returns The digest.
 */
async function shownDigest(page: Page): Promise<string> {
  const output = page.getByRole("status", { name: "Snapshot digest" });
  await expect(output).toHaveText(DIGEST, { timeout: VIEW_MS });

  return (await output.textContent()) ?? "";
}

/**
 * Runs a flocking system from its document, shows the document in each view of the editor, type checks its TypeScript and runs its Python in Pyodide.
 * @param page - Flocking's page.
 */
async function flockingWorkbench(page: Page): Promise<void> {
  // A step or a play sent before the runner has drawn its first frame is not taken, so the run waits for the world; the run controls hold still as the frame arrives (the layout check holds them so).
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
    timeout: VIEW_MS,
  });
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Play" })
    .click();
  await expect
    .poll(async () =>
      Number(
        TICK_PATTERN.exec((await page.getByTestId("metrics").textContent()) ?? "")?.groups?.tick,
      ),
    )
    .toBeGreaterThan(MIN_TICKS);
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Pause" })
    .click();
  await showSource(page, "Blocks");
  await showSource(page, "TypeScript");
  // The check resolves the TypeScript library and the model API from the cached worker and declarations, so the printed program has no problem of types.
  expect(await typeProblems(page)).toBe(0);
  await showSource(page, "Python");
  const run = viewFrame(page, "Python").getByRole("form", { name: "Run in Python" });
  await run.getByLabel("Seed").fill(String(SEED));
  await run.getByLabel("Ticks").fill(String(PYTHON_TICKS));
  await run.getByRole("button", { name: "Run in Python" }).click();
  await expect(run.getByRole("status")).toHaveText(
    `Tick ${String(PYTHON_TICKS)}, snapshot digest ${registeredDigest("flocking", SEED, PYTHON_TICKS)}`,
    { timeout: READY_MS },
  );
}

/**
 * Runs the worked example's search on the worker pool from the experiment page and checks its downloaded log is the one the same search writes in Node.
 * @param page - The experiment page.
 */
async function presetSearch(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Run the search" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Done." })).toBeVisible({
    timeout: READY_MS,
  });
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the log (JSON lines)" }).click();
  const written = readFileSync(await (await downloading).path(), "utf8");
  const rows: unknown[] = written
    .trimEnd()
    .split("\n")
    .map((line): unknown => JSON.parse(line));
  expect(rows).toEqual(presetRows());
}

/** The fragment of an experiment link, which the experiment page writes into the address. */
const EXPERIMENT_LINK = /#\/experiment\/\d+\.[\w-]+$/u;

/**
 * Every kind of route the router reads (`parseRoute` in `app/src/route.ts`), each with the links of it the visit opens with the network cut, in the order they are opened. The type requires an entry for every kind of route and every kind of model a run link names, so a route the router gains fails the type check until it is opened here.
 * @param links - The links that hold a state.
 * @returns The links, by the kind of route each is.
 */
function offlineRoutes(links: StateLinks): Readonly<Record<Route["kind"], readonly OfflineLink[]>> {
  // The experiment link is the one the app writes for the worked example, so it is read once that page has written it.
  let experiment: string | undefined;
  const runs = {
    document: [
      link("the Game of Life as edited, from its link", links.edited, async (page) => {
        await headed(page, titleOf("life"));
        await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(RUN_TICKS)}`, {
          timeout: VIEW_MS,
        });
        // The edited setup seeds another first state, so the world is the edited document's and not the library's.
        expect(await shownDigest(page)).not.toBe(registeredDigest("life", SEED, RUN_TICKS));
        await showView(page, "TypeScript");
        await expect(
          viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" }),
        ).toContainText(`.setup(${PRINTED_EDITED_SALT}`);
      }),
      link(
        "heavens-river as edited (a changed number, a renamed variable, a comment), from its link relative to the template",
        links.heavens.hash,
        async (page) => {
          await headed(page, titleOf("heavens-river"));
          await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(RUN_TICKS)}`, {
            timeout: VIEW_MS,
          });
          // The world is the edited document's, which the engine in Node builds from the same program: the digest of the world after the link's ticks.
          expect(await shownDigest(page)).toBe(links.heavens.digest);
          await showView(page, "TypeScript");
          // The code view draws only the lines near what it shows, so it is paged to each line.
          await links.heavens.lines.reduce(async (previous, text) => {
            await previous;
            await pageTo(page, "TypeScript", text);
          }, Promise.resolve());
        },
      ),
    ],
    id: [
      link("the Game of Life at a tick, from its link", links.registered, async (page) => {
        await headed(page, titleOf("life"));
        await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(RUN_TICKS)}`, {
          timeout: VIEW_MS,
        });
        expect(await shownDigest(page)).toBe(registeredDigest("life", SEED, RUN_TICKS));
      }),
    ],
    source: [
      link("a model written in TypeScript, from its link", links.code.typescript, async (page) => {
        await headed(page, CODE_HEADINGS.typescript);
        const source = page.getByRole("region", { name: "Model source" });
        await source.getByRole("button", { exact: true, name: "Run the code" }).click();
        await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(CODE_TICKS)}`, {
          timeout: VIEW_MS,
        });
        expect(await shownDigest(page)).toBe(typescriptDigest());
        // The model names itself once its code has run.
        await headed(page, titleOf("life"));
      }),
      link("a model written in Python, from its link", links.code.python, async (page) => {
        await headed(page, CODE_HEADINGS.python);
        const source = page.getByRole("region", { name: "Model source" });
        await source.getByRole("button", { exact: true, name: "Run the code" }).click();
        await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(CODE_TICKS)}`, {
          timeout: READY_MS,
        });
        expect(await shownDigest(page)).toBe(registeredDigest("life", CODE_SEED, CODE_TICKS));
        await headed(page, titleOf("life"));
      }),
    ],
  } satisfies Record<ModelReference["kind"], readonly OfflineLink[]>;

  return {
    gallery: ["#/", "#", ""].map((hash) =>
      link(`the gallery at "${hash}"`, hash, async (page) => {
        await headed(page, "Models");
        await expect(page.getByTestId("offline-status")).toHaveAttribute("data-offline", "ready", {
          timeout: VIEW_MS,
        });
      }),
    ),
    model: [
      ...MODELS.map((id) =>
        link(`${id} shown and stepped`, `#/model/${id}`, async (page) => {
          await stepModel(page, id);
        }),
      ),
      link(
        "flocking run, its document as blocks, TypeScript and Python, type checked and run in Pyodide",
        "#/model/flocking",
        flockingWorkbench,
      ),
      link("a model the library does not have", `#/model/${UNKNOWN_MODEL}`, async (page) => {
        await headed(page, "No such model");
        await expect(
          page.getByText(`The library has no model called ${UNKNOWN_MODEL}.`),
        ).toBeVisible();
      }),
    ],
    run: [...runs.id, ...runs.document, ...runs.source],
    "my-models": [
      link("my models", "#/mine", async (page) => {
        await headed(page, "My models");
      }),
    ],
    "new-model": [
      link("a blank block model", "#/new", async (page) => {
        await headed(page, "My model");
        await shownDigest(page);
        await showView(page, "Blocks");
      }),
    ],
    "my-model": [
      link("a model this browser does not keep", "#/mine/none", async (page) => {
        await headed(page, "No such model in this browser");
      }),
    ],
    experiments: [
      link("the experiments", "#/experiments", async (page) => {
        await headed(page, "Experiments");
        // The side panel's model list links the Reservoir valley model too, so the worked example's card is found in the page.
        await expect(
          page.getByRole("main").getByRole("link", { name: /Reservoir valley/u }),
        ).toBeVisible({ timeout: VIEW_MS });
      }),
    ],
    "new-experiment": [
      link("a new experiment on a model", "#/experiments/model/life", async (page) => {
        await headed(page, `Experiment: ${titleOf("life")}`);
        await expect(page).toHaveURL(EXPERIMENT_LINK);
      }),
    ],
    "new-own-experiment": (["typescript", "python"] as const).map((language) =>
      link(
        `a new experiment on ${language}, whose code runs in the experiment's own worker`,
        links.experiments[language],
        async (page) => {
          await page.getByRole("button", { name: "Run the code" }).click({ timeout: VIEW_MS });
          await expect(
            page.getByRole("heading", { level: 1, name: `Experiment: ${titleOf("life")}` }),
          ).toBeVisible({ timeout: READY_MS });
          await expect(page).toHaveURL(EXPERIMENT_LINK);
        },
      ),
    ),
    preset: [
      link("the worked example", `#/experiments/example/${PRESET}`, async (page) => {
        await headed(page, `Experiment: ${titleOf(PRESET_SEARCH.model)}`);
        await expect(page).toHaveURL(EXPERIMENT_LINK);
        experiment = new URL(page.url()).hash;
      }),
    ],
    experiment: [
      {
        check: async (page) => {
          await headed(page, `Experiment: ${titleOf(PRESET_SEARCH.model)}`);
          await presetSearch(page);
        },
        hash: () => {
          if (experiment === undefined) {
            throw new Error("the worked example wrote no experiment link");
          }

          return experiment;
        },
        name: "the worked example's experiment link, its search run on the worker pool",
      },
    ],
    unknown: [
      link("the page for an address the app does not have", UNKNOWN_HASH, async (page) => {
        await headed(page, "Page not found");
        await expect(page.getByText(`There is nothing at ${UNKNOWN_HASH}.`)).toBeVisible();
      }),
    ],
  };
}

/** The most one document opened offline was measured to take, its own checks included: 23 seconds, in Firefox, for the edited heavens-river link (the largest document, whose world the page builds in the browser's engine before it shows its tick), on a local build on a twenty-core host, where flocking's workbench took 20 seconds and every other document less; against the deployed site on a ten-core host the most was 17 seconds, in Chromium, for the first document opened from the caches and for the link whose search runs on the worker pool. */
const OFFLINE_LINK_MEASURED_MS = 23_000;
/** What one document opened offline may take: twice the most measured, for a slower runner. */
const LINK_MS = 2 * OFFLINE_LINK_MEASURED_MS;

test("after one visit, every route, a model, a Python model and an experiment work with the network cut", async ({
  browserName,
  context,
  page,
}) => {
  const routes = offlineRoutes({
    code: { python: await codeLink("python"), typescript: await codeLink("typescript") },
    edited: await runLink({ document: editedLife(), id: "life", kind: "document" }),
    experiments: {
      python: await ownExperimentLink("python"),
      typescript: await ownExperimentLink("typescript"),
    },
    heavens: await editedHeavensRiver(test.info().outputPath("printed")),
    registered: await runLink({ id: "life", kind: "id" }),
  });
  const opened = Object.entries(routes);
  // The online visit downloads the whole app and the Python runtime within `READY_MS`; then the gallery is opened offline to read the caches, and each link after it.
  test.setTimeout(READY_MS + (1 + opened.flatMap(([, links]) => links).length) * LINK_MS);
  const server: BuildServer | undefined =
    DEPLOYED === undefined ? await serveBuild(DIST) : undefined;
  try {
    const base = DEPLOYED ?? server?.origin;
    if (base === undefined) {
      throw new Error("no address to check");
    }
    const watch = await watchFaults(context, page, new URL(base).origin);

    // The one visit, in a context with nothing stored: the app caches everything it needs and says so.
    await page.goto(base);
    await offlineReady(page, watch);

    // The service worker and the web app manifest are read online: the first is never cached, and the second names the icons.
    const worker = await page.request.get(new URL("sw.js", base).href);
    const workerSource = await worker.text();
    const manifest: unknown = await (
      await page.request.get(new URL("manifest.webmanifest", base).href)
    ).json();
    const precache = precacheManifest(workerSource);

    // Before the network is cut, so a file the install lost fails here, named, and not as a page that will not draw.
    const stored = new Set((await cachedRequests(page)).map(({ url }) => url));
    expect(
      precache.map((path) => new URL(path, base).href).filter((address) => !stored.has(address)),
      "files the service worker precaches that its caches lack once the app says it is ready",
    ).toEqual([]);

    await test.step("the service worker checks for a new version and offers none while the same one is served", async () => {
      // The update notice needs a service worker script whose bytes differ from the installed one's, which only a second deployment serves; `e2e/update.e2e.spec.ts` and `e2e/update-pending.e2e.spec.ts` take one from a second local build in every engine. Here the deployed worker is the one the browser registered, an update check against the same deployment finds nothing to install and the page offers no update, and the worker takes the message the notice's Reload sends.
      const registration = await page.evaluate<readonly (string | null)[]>(
        "navigator.serviceWorker.getRegistration().then(async (registration) => { await registration.update(); return [registration.scope, registration.active?.scriptURL ?? null, registration.installing?.scriptURL ?? null, registration.waiting?.scriptURL ?? null]; })",
      );
      expect(registration).toEqual([
        new URL("./", base).href,
        new URL("sw.js", base).href,
        null,
        null,
      ]);
      await expect(page.getByTestId("update-prompt")).toHaveCount(0);
      expect(workerSource).toContain("SKIP_WAITING");
    });

    server?.cut();
    await cutNetwork(context, browserName);

    await test.step("the caches hold the engine, the Python runtime, the editor's worker and the icons, and serve each", async () => {
      await openFresh(page, watch, "#/");
      const held = await cachedRequests(page);
      const precached = new Set(
        held.filter(({ cache }) => cache.includes("precache")).map(({ url }) => url),
      );
      const addressOf = (path: string): string => new URL(path, base).href;
      // Every file of the build's manifest is held, and each kind of file the app needs is among them.
      expect(precache.map(addressOf).filter((address) => !precached.has(address))).toEqual([]);
      for (const [kind, pattern] of Object.entries(PRECACHED_KINDS)) {
        expect(
          precache.filter((path) => pattern.test(path)),
          kind,
        ).not.toEqual([]);
      }
      // The icons the web app manifest names are precached: the app is installable offline.
      for (const icon of iconsOf(manifest)) {
        expect(precache, icon).toContain(icon);
      }
      // The Python runtime is in its own cache, a file for each of Pyodide's and the wheel.
      const runtime = held.filter(
        ({ cache, url }) =>
          cache.startsWith(PYTHON_CACHE_PREFIX) && url.includes(`/${PYODIDE_DIRECTORY}`),
      );
      for (const file of PYTHON_RUNTIME_FILES) {
        expect(
          runtime.filter(({ url }) => file.test(url)),
          String(file),
        ).not.toEqual([]);
      }
      // Each is served with the network cut, not only stored.
      expect(
        await unloadable(page, [...precache.map(addressOf), ...runtime.map(({ url }) => url)]),
      ).toEqual([]);
    });

    // Every route, each opened as a fresh document so it is answered from the caches, in the order the table gives.
    await opened.reduce(async (previous, [kind, links]) => {
      await previous;
      await links.reduce(async (before, { check, hash, name }) => {
        await before;
        await test.step(`${kind}: ${name}`, async () => {
          const fragment = hash();
          expect(parseRoute(fragment).kind, fragment).toBe(kind);
          await openFresh(page, watch, fragment);
          await check(page);
        });
      }, Promise.resolve());
    }, Promise.resolve());

    // No request reached the cut server but the browser's own checks for a new service worker: everything came from the service worker's caches.
    if (server !== undefined) {
      expect(
        server
          .refused()
          .filter((path) => !NEVER_CACHED.some(({ pattern }) => pattern.test(path.slice(1)))),
      ).toEqual([]);
    }
    expect(watch.faults).toEqual({ errors: [], failed: [], foreign: [] });
  } finally {
    await server?.close();
  }
});
