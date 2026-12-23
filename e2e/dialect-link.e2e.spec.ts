import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { printPython, printTypeScript } from "../src/document/index.ts";
import { fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import { runPrinted } from "../test/support/printed-corpus.ts";
import type { MotesDocument } from "../src/document/index.ts";
import { CODE_SEED, CODE_TICKS, codeLink } from "./support/code-links.ts";
import { editSalt, NEW_SALT, PRINTED_SALT, stateOf } from "./support/life-editing.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { showOnly, showView, VIEWS, viewFrame } from "./support/views.ts";
import type { View } from "./support/views.ts";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A window wide enough for the three views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** Opening the model page and building the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The parameter value the links hold, apart from the model's default. */
const VALUES = { density: 0.5 } as const;
/** The name of a model the library does not have. */
const OWN_NAME = "windy-life";
/** The title of the user's own model, which heads its page. */
const OWN_TITLE = "Life in the wind";
/** A line outside the dialect. */
const OUTSIDE = "while (false) {}";

/** The language each code view shows. */
const LANGUAGES = { Python: "python", TypeScript: "typescript" } as const;
/** Each language's printer. */
const PRINTERS = { python: printPython, typescript: printTypeScript } as const;

/**
 * The Game of Life's template as a model of the user's own.
 * @param name - The model's name.
 * @returns The document.
 */
async function ownLife(name: string): Promise<MotesDocument> {
  const template = await diskTemplates("life");
  if (template === undefined) {
    throw new Error("there is no template of the Game of Life");
  }

  return { ...template, name, title: OWN_TITLE };
}

/**
 * A document's code as a person might write it, with quotes the printers never write.
 * @param document - The document.
 * @param language - The language.
 * @returns The code.
 */
function handWritten(document: MotesDocument, language: "python" | "typescript"): string {
  return PRINTERS[language](document).text.replaceAll('"', "'");
}

/** The setup's salt as the views show it. */
interface ShownSalt {
  /** In the blocks: a decimal number. */
  readonly blocks: string;
  /** In both languages: as the printers write it. */
  readonly code: string;
}

/**
 * Checks the three views of the user's own model are offered and hold it, showing each in turn.
 * @param page - The model's page.
 * @param salt - The setup's salt.
 */
async function viewsHold(page: Page, salt: ShownSalt): Promise<void> {
  await VIEWS.reduce<Promise<void>>(async (previous, view) => {
    await previous;
    await showView(page, view);
    const frame = viewFrame(page, view);
    await expect(
      view === "Blocks"
        ? frame.locator('[id^="b/setup_field"].blocklyEditableField')
        : frame.locator(".cm-line").filter({ hasText: ".setup(" }),
    ).toContainText(view === "Blocks" ? salt.blocks : salt.code);
  }, Promise.resolve());
}

/**
 * The stage's snapshot digest once it shows the world at the link's tick.
 * @param page - The page.
 * @param digest - The digest it must show.
 */
async function stageShows(page: Page, digest: string): Promise<void> {
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toHaveText(digest, {
    timeout: OPEN_MS,
  });
}

const OPENED = [
  { from: "TypeScript", name: OWN_NAME },
  { from: "Python", name: "life" },
] as const satisfies readonly { readonly from: View; readonly name: string }[];

for (const { from, name } of OPENED) {
  test(`a link to ${from} of the block dialect named ${name} opens as blocks, TypeScript and Python at its seed, tick and values, keeps the code as written, and reopens from its address`, async ({
    page,
  }) => {
    const language = LANGUAGES[from];
    const source = handWritten(await ownLife(name), language);
    using world = createModelWorld("life", VALUES, CODE_SEED);
    world.run(CODE_TICKS);
    const digest = fnv1a64(world.serialise());
    await page.setViewportSize(WIDE);
    await page.goto(`/${await codeLink(language, { source, values: VALUES })}`);
    const heading = page.getByRole("heading", { exact: true, level: 1, name: OWN_TITLE });
    await expect(heading).toBeVisible({ timeout: OPEN_MS });
    await stageShows(page, digest);
    await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(CODE_TICKS)}`);
    await viewsHold(page, { blocks: String(Number(PRINTED_SALT.from)), code: PRINTED_SALT.from });
    // The window shows one view at a time beside the world, so the code's own view is shown again.
    await showView(page, from);
    await expect(viewFrame(page, from).getByRole("textbox", { name: from })).toContainText(
      `model('${name}')`,
    );
    // The address keeps the code as written, so a reload opens the same page.
    await expect
      .poll(async () => (await stateOf(page.url())).model)
      .toEqual({
        kind: "source",
        source,
      });
    await page.reload();
    await stageShows(page, digest);
    await expect(heading).toBeVisible();
  });
}

for (const view of VIEWS) {
  test(`an edit in the ${view} view of a model opened from a link to its code reaches the other two views, the world and the address`, async ({
    page,
  }, info) => {
    const document = await ownLife(OWN_NAME);
    const edited: MotesDocument = { ...document, setup: { ...document.setup, salt: NEW_SALT } };
    // An edit builds the world again at tick 0.
    const { digest } = await runPrinted(edited, OWN_NAME, info.outputPath("program"), {
      seed: CODE_SEED,
      ticks: 0,
      values: VALUES,
    });
    await page.setViewportSize(WIDE);
    await page.goto(
      `/${await codeLink("typescript", { source: handWritten(document, "typescript"), values: VALUES })}`,
    );
    await showOnly(page, view);
    await editSalt(page, view);
    await stageShows(page, digest);
    await viewsHold(page, { blocks: String(NEW_SALT), code: PRINTED_SALT.to });
    // The address carries the document from then on, as the user's own: it names no library model.
    await expect
      .poll(async () => {
        const { model } = await stateOf(page.url());

        return model.kind === "document"
          ? { id: model.id, name: model.document.name, salt: model.document.setup.salt }
          : model.kind;
      })
      .toEqual({ id: undefined, name: OWN_NAME, salt: NEW_SALT });
    await page.reload();
    await stageShows(page, digest);
    await expect(
      page.getByRole("heading", { exact: true, level: 1, name: OWN_TITLE }),
    ).toBeVisible();
    await showView(page, view);
  });
}

test("code outside the block dialect that an edit brings into it is offered as blocks and code, with no accessibility violations", async ({
  page,
}) => {
  const source = printTypeScript(await ownLife(OWN_NAME)).text;
  await page.setViewportSize(WIDE);
  await page.goto(
    `/${await codeLink("typescript", { source: `${source}${OUTSIDE}\n`, values: VALUES })}`,
  );
  const code = page
    .getByRole("region", { name: "Model source" })
    .getByRole("textbox", { name: "TypeScript" });
  const offer = page.getByRole("button", { name: "Show as blocks and code" });
  await expect(code).toContainText(OUTSIDE, { timeout: OPEN_MS });
  await expect(offer).toBeHidden();
  await code.locator(".cm-line").filter({ hasText: OUTSIDE }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Delete");
  await expect(offer).toBeVisible();
  await settleColours(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  await offer.click();
  await viewsHold(page, { blocks: String(Number(PRINTED_SALT.from)), code: PRINTED_SALT.from });
  await expect.poll(async () => (await stateOf(page.url())).seed).toBe(CODE_SEED);
});
