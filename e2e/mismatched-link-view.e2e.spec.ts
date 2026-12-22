import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import type { ModelWorld } from "@mearman/motes-wasm";
import type { MotesDocument } from "../src/document/index.ts";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION, fnv1a64 } from "../src/web/index.ts";
import type { ModelReference, ViewOptions } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import { isModelWorld, loadPrinted } from "../test/support/printed-corpus.ts";

/** Opening a link builds heavens-river and runs it to the link's tick, on a loaded machine and in the slowest engine; this only guards against a hang. */
const OPEN_MS = 90_000;
const MODEL = "heavens-river";
/** The seed and tick of the link the defect was seen with. */
const SEED = 7;
const TICK = 3;
/** The salt of heavens-river's setup in its template, and the one the edit gives it, which seeds the world differently. */
const SALT = { from: 0x48_52_00_01, to: 0x48_52_00_02 };
const DIGEST = /^[0-9a-f]{16}$/u;
/** A plane slice of the first two axes held at the origin, with no three-dimensional view: a view for a lattice, which heavens-river's orbital space does not have. */
const PLANE: ViewOptions = { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 };

/**
 * The template document of heavens-river with its setup's salt changed, as an edit in the editor makes it.
 * @returns The edited document.
 */
async function editedTemplate(): Promise<MotesDocument> {
  const template = await diskTemplates(MODEL);
  if (template === undefined) {
    throw new Error(`${MODEL} has no template document`);
  }
  if (template.setup.salt !== SALT.from) {
    throw new Error(`the template's salt is ${String(template.setup.salt)}, not the one edited`);
  }

  return { ...template, setup: { ...template.setup, salt: SALT.to } };
}

/**
 * The address of a run of heavens-river at the link's seed and tick, with the plane view.
 * @param model - The registered model, or the edited document.
 * @returns The address, from the hash on.
 */
async function linkTo(model: ModelReference): Promise<string> {
  const text = await encodeState(
    { engine: ENGINE_MAJOR_VERSION, model, seed: SEED, tick: TICK, values: {}, view: PLANE },
    deflateCodec,
    diskTemplates,
  );

  return `/#/run/${text}`;
}

/**
 * The digest of a world at the link's tick, computed in Node: the reference every browser must reproduce.
 * @param world - The world, freshly built at the link's seed.
 * @returns The digest.
 */
function digestAt(world: ModelWorld): string {
  world.run(TICK);

  return fnv1a64(world.serialise());
}

/**
 * Collects every error the page and its workers report: uncaught exceptions and error messages on the console, where an exception a worker does not catch lands.
 * @param page - The page, before it navigates.
 * @returns The errors, filled as they come.
 */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("worker", (worker) => {
    worker.on("console", (message) => {
      if (message.type() === "error") {
        errors.push(message.text());
      }
    });
  });

  return errors;
}

/**
 * Opens a link and checks it reaches its tick with the reference digest and no error.
 * @param page - The page.
 * @param link - The link.
 * @param reference - The digest the world must show.
 */
async function opensAt(page: Page, link: string, reference: string): Promise<void> {
  const errors = errorsOf(page);
  await page.goto(link);
  await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(TICK)}`, {
    timeout: OPEN_MS,
  });
  const digest = page.getByRole("status", { name: "Snapshot digest" });
  await expect(digest).toHaveText(DIGEST, { timeout: OPEN_MS });
  expect({ digest: await digest.textContent(), errors }).toEqual({ digest: reference, errors: [] });
}

test("a heavens-river link with a plane view, which its orbital space lacks, opens at its tick with the engine's digest", async ({
  page,
}) => {
  await opensAt(
    page,
    await linkTo({ id: MODEL, kind: "id" }),
    digestAt(createModelWorld(MODEL, {}, SEED)),
  );
});

test("an edited heavens-river document linked with a plane view opens at its tick with the digest of its program in Node", async ({
  page,
}) => {
  const document = await editedTemplate();
  // The edited document's printed TypeScript, loaded in Node as the library's checks of printed programs load it.
  const directory = mkdtempSync(join(tmpdir(), "motes-mismatched-link-"));
  let reference: string;
  try {
    const world = (await loadPrinted(document, MODEL, directory)).build(SEED);
    if (!isModelWorld(world)) {
      throw new TypeError("the edited document's program built no world");
    }
    reference = digestAt(world);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
  await opensAt(page, await linkTo({ document, id: MODEL, kind: "document" }), reference);
});
