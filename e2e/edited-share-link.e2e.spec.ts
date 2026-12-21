import { chromium, expect, firefox, webkit } from "@playwright/test";
import { diagnosedIn, observe, test } from "./support/stall-diagnostics.ts";
import type { BrowserType, Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { MAX_LINK_PAYLOAD_CHARACTERS } from "../src/document/index.ts";
import {
  base64urlDecode,
  decodeState,
  deflateCodec,
  fnv1a64,
  utf8Decode,
} from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState } from "../src/web/index.ts";
import { isEngineName, launchOptionsFor } from "./engine-launch.ts";
import { addLineAfter, showOnly, showView, VIEWS, viewFrame } from "./support/views.ts";
import type { View } from "./support/views.ts";

/** Opening the model page and rebuilding the world from a printed program on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A window wide enough for the editor beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** The seed the model page opens at. */
const SEED = 1;
/** The ticks stepped before the link is copied. */
const STEPS = 3;
const DIGEST = /^[0-9a-f]{16}$/u;
const PREFIX = "#/run/";
/** The salt the edit gives the Game of Life's setup, which seeds its first state differently from the template's. */
const NEW_SALT = 4242;
/** The template's salt and the edited one as both code views print them, in lower case hex. */
const PRINTED_SALT = { from: "0x2a2a", to: "0x1092" };
/** The salt of heavens-river's first tier as the TypeScript prints it, and the edit's, which seeds the tier differently. */
const HEAVENS_SALT = { from: "0x48520001", to: "0x48520002" };
/** The comment the edit of heavens-river adds below the model's line. */
const HEAVENS_COMMENT = "// An edit of the template, which the link carries.";
/** The template version of the heavens-river link, a digest's length of lower-case hex. */
const VERSION = /^[0-9a-f]{16}$/u;
/** The payload's `d` of a link relative to its template. */
const EDIT_FORM = 2;
/** Lines of the comment too large for a link, and characters in each: with no repeat for a link to leave out, it needs more than a link holds. */
const NOISE_LINES = 120;
const NOISE_LINE_LENGTH = 80;
/** The multiplier and increment of the linear congruential generator that makes the comment's letters; its modulus is 2 to the 32. */
const LCG_MULTIPLIER = 1_664_525;
const LCG_INCREMENT = 1_013_904_223;
const LCG_BITS = 32;
const LCG_MODULUS = 2 ** LCG_BITS;
const LETTERS = 26;
const FIRST_LETTER = 97;
/** The browser engines the link is opened in, by Playwright's name for each, as `MOTES_BROWSERS` limits them. */
const ENGINES: Readonly<Record<string, BrowserType>> = { chromium, firefox, webkit };
const requested = (process.env.MOTES_BROWSERS ?? Object.keys(ENGINES).join(",")).split(",");
/** How long a page of the code view is given to be drawn before the next is asked for. */
const PAGE_MS = 1000;
/** Where the page's copy of the link is kept, in place of the clipboard, which Playwright can read in Chromium only. */
const COPIED = "motesCopiedLink";

/**
 * The digest of a registered model's world, which the stage shows until the document is edited.
 * @param model - The model's id.
 * @param ticks - The ticks run from the start.
 * @returns The digest.
 */
function registeredDigest(model: string, ticks: number): string {
  using world = createModelWorld(model, {}, SEED);
  world.run(ticks);

  return fnv1a64(world.serialise());
}

/**
 * Keeps what the page copies to the clipboard where the check can read it in every engine.
 * @param page - The page, before it navigates.
 */
async function captureCopies(page: Page): Promise<void> {
  await page.addInitScript({
    content: `Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text) => { globalThis.${COPIED} = text; },
    });`,
  });
}

/**
 * The last link the page copied.
 * @param page - The page.
 * @returns The link, or undefined while none has been copied.
 */
async function copiedLink(page: Page): Promise<string | undefined> {
  const copied: unknown = await page.evaluate(`globalThis.${COPIED}`);

  return typeof copied === "string" ? copied : undefined;
}

/**
 * The state a link holds, read with the library's own decoder.
 * @param link - The link.
 * @returns The state.
 */
async function stateOf(link: string): Promise<ViewerState> {
  const { hash } = new URL(link);
  if (!hash.startsWith(PREFIX)) {
    throw new Error(`the link ${link} holds no run`);
  }

  return decodeState(hash.slice(PREFIX.length), deflateCodec, diskTemplates);
}

/**
 * The snapshot digest a page shows once its world is built.
 * @param page - The viewer.
 * @returns The digest.
 */
async function shownDigest(page: Page): Promise<string> {
  const output = page.getByRole("status", { name: "Snapshot digest" });
  await expect(output).toHaveText(DIGEST, { timeout: OPEN_MS });

  return (await output.textContent()) ?? "";
}

/**
 * Changes the setup's salt in one view of the editor, as a user would there.
 * @param page - The model's page, with the view shown alone.
 * @param view - The view.
 */
async function editSalt(page: Page, view: View): Promise<void> {
  if (view === "Blocks") {
    // The setup hat's own field, its salt, apart from the fields of the steps it holds.
    const salt = viewFrame(page, "Blocks").locator('[id^="b/setup_field"].blocklyEditableField');
    const input = page.locator(".blocklyHtmlInput");
    await expect
      .poll(async () => {
        await salt.click();

        return input.isVisible();
      })
      .toBe(true);
    await input.fill(String(NEW_SALT));
    await input.press("Enter");

    return;
  }
  const { from, to } = PRINTED_SALT;
  // A double click selects the whole number, which is then typed over.
  await viewFrame(page, view)
    .locator(".cm-line")
    .filter({ hasText: `.setup(${from}` })
    .locator("span", { hasText: new RegExp(`^${from}$`, "u") })
    .dblclick();
  await page.keyboard.insertText(to);
}

/**
 * Steps the stage with its Step button, each press after the tick before it is shown.
 * @param page - The viewer.
 * @param ticks - How many ticks.
 */
async function step(page: Page, ticks: number): Promise<void> {
  const metrics = page.getByTestId("metrics");
  await Array.from({ length: ticks }, (_, index) => index + 1).reduce<Promise<void>>(
    async (previous, tick) => {
      await previous;
      await page.getByRole("button", { exact: true, name: "Step" }).click();
      await expect(metrics).toContainText(`Tick ${String(tick)}`);
    },
    Promise.resolve(),
  );
}

/** What a fresh browser shows for the link. */
interface Reopened {
  readonly digest: string;
  /** The TypeScript line that holds each text looked for, in the order looked for. */
  readonly lines: readonly string[];
}

/**
 * Opens a link in a fresh browser of an engine, with nothing kept from the page that copied it, and reads the world's digest and the TypeScript lines that hold some texts. The code view draws only the lines near what it shows, so it is paged to each.
 * @param name - Playwright's name for the engine.
 * @param baseURL - The address the app is served at.
 * @param link - The link.
 * @param texts - Texts each found on exactly one line of the TypeScript.
 * @returns The digest and the lines.
 */
async function openIn(
  name: string,
  baseURL: string,
  link: string,
  texts: readonly string[],
): Promise<Reopened> {
  const engine = ENGINES[name];
  if (engine === undefined || !isEngineName(name)) {
    throw new Error(`MOTES_BROWSERS names an unknown engine ${name}`);
  }
  // Each engine's own launch options, since the project's would otherwise reach every engine launched from it.
  const browser = await engine.launch(launchOptionsFor(name));
  try {
    const page = await browser.newPage({ baseURL, viewport: WIDE });
    const diagnostics = await observe(page);

    return await diagnosedIn(diagnostics, async () => {
      await page.goto(link);
      await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(STEPS)}`, {
        timeout: OPEN_MS,
      });
      const digest = await shownDigest(page);
      await showView(page, "TypeScript");
      const lines = await texts.reduce<Promise<readonly string[]>>(async (previous, text) => {
        const found = await previous;
        await pageTo(page, text);
        const line = viewFrame(page, "TypeScript").locator(".cm-line").filter({ hasText: text });

        return [...found, await line.innerText()];
      }, Promise.resolve([]));

      return { digest, lines };
    });
  } finally {
    await browser.close();
  }
}

/**
 * Opens a link in a fresh browser of each engine `MOTES_BROWSERS` names, one engine at a time, so no two run at once.
 * @param baseURL - The address the app is served at.
 * @param link - The link.
 * @param texts - Texts each found on exactly one line of the TypeScript, in the order they appear.
 * @returns What each engine shows, in the order of the names.
 */
async function openEach(
  baseURL: string,
  link: string,
  texts: readonly string[],
): Promise<readonly Reopened[]> {
  return requested.reduce<Promise<readonly Reopened[]>>(
    async (previous, name) => [...(await previous), await openIn(name, baseURL, link, texts)],
    Promise.resolve([]),
  );
}

/**
 * Brings a line of a code view into the drawn lines by paging down from the top, since the view draws only the lines near what is shown.
 * @param page - The model's page, with the code view shown.
 * @param text - Text found on exactly one line of the view.
 */
async function pageTo(page: Page, text: string): Promise<void> {
  const editor = viewFrame(page, "TypeScript");
  const line = editor.locator(".cm-line").filter({ hasText: text });
  await editor.locator(".cm-line").first().click();
  await expect(async () => {
    await page.keyboard.press("PageDown");
    await expect(line).toHaveCount(1, { timeout: PAGE_MS });
  }).toPass();
}

/**
 * The payload of a link: the JSON its second segment holds.
 * @param link - The link.
 * @returns The payload and the length of the link's third segment.
 */
function payloadOf(link: string): { readonly payload: unknown; readonly third: number } {
  const [, payload, third] = new URL(link).hash.slice(PREFIX.length).split(".");
  const parsed: unknown = JSON.parse(utf8Decode(base64urlDecode(payload ?? "")));

  return { payload: parsed, third: third?.length ?? 0 };
}

/**
 * Comment lines of pseudo-random letters, which no run of the template or of each other shortens.
 * @returns The lines, each a TypeScript comment.
 */
function noise(): string {
  let state = 1;
  const next = (): number => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;

    return state;
  };

  return Array.from(
    { length: NOISE_LINES },
    () =>
      `// ${Array.from({ length: NOISE_LINE_LENGTH }, () => String.fromCodePoint(FIRST_LETTER + (next() % LETTERS))).join("")}`,
  ).join("\n");
}

for (const view of VIEWS) {
  test(
    `an edit in the ${view} view rides in the copied link, which opens the edited world in a fresh browser of every engine`,
    { tag: "@cross-engine" },
    async ({ baseURL, page }) => {
      if (baseURL === undefined) {
        throw new Error("the configuration gives no base address");
      }
      await captureCopies(page);
      await page.setViewportSize(WIDE);
      await page.goto("/#/model/life");
      const digest = page.getByRole("status", { name: "Snapshot digest" });
      await expect(digest).toHaveText(registeredDigest("life", 0), { timeout: OPEN_MS });
      await showOnly(page, view);
      await editSalt(page, view);
      // The world is built again from the edited document, at tick 0: no longer the registered model's.
      await expect(digest).not.toHaveText(registeredDigest("life", 0), { timeout: OPEN_MS });
      await expect(page.getByTestId("metrics")).toContainText("Tick 0");
      await step(page, STEPS);
      const edited = await shownDigest(page);
      expect(edited).not.toBe(registeredDigest("life", STEPS));

      await page.getByRole("button", { exact: true, name: "Copy link" }).click();
      await expect.poll(async () => copiedLink(page)).toMatch(/#\/run\//u);
      const link = (await copiedLink(page)) ?? "";
      const state = await stateOf(link);
      expect(state.model.kind).toBe("document");
      expect(state.model.kind === "document" ? state.model.document.setup.salt : undefined).toBe(
        NEW_SALT,
      );
      expect(state.tick).toBe(STEPS);

      const opened = await openEach(baseURL, link, [`.setup(${PRINTED_SALT.to}`]);
      expect(
        Object.fromEntries(requested.map((name, index) => [name, opened[index]?.digest])),
      ).toEqual(Object.fromEntries(requested.map((name) => [name, edited])));
      for (const reopened of opened) {
        expect(reopened.lines).toEqual([expect.stringContaining(`.setup(${PRINTED_SALT.to}`)]);
      }
    },
  );
}

test(
  "an edit of heavens-river, whose whole document is longer than a link holds, rides in the copied link relative to its template and opens the edited world in a fresh browser of every engine",
  { tag: "@cross-engine" },
  async ({ baseURL, page }) => {
    if (baseURL === undefined) {
      throw new Error("the configuration gives no base address");
    }
    await captureCopies(page);
    await page.setViewportSize(WIDE);
    await page.goto("/#/model/heavens-river");
    const digest = page.getByRole("status", { name: "Snapshot digest" });
    await expect(digest).toHaveText(registeredDigest("heavens-river", 0), { timeout: OPEN_MS });
    await showOnly(page, "TypeScript");
    // The model's line is below a long import and the first tier's setup further down, past the lines the code view draws, so the view is paged down to each.
    await pageTo(page, 'model("heavens-river")');
    await addLineAfter(page, "TypeScript", 'model("heavens-river")', HEAVENS_COMMENT);
    await pageTo(page, `.setup(${HEAVENS_SALT.from}`);
    await viewFrame(page, "TypeScript")
      .locator(".cm-line")
      .filter({ hasText: `.setup(${HEAVENS_SALT.from}` })
      .locator("span", { hasText: new RegExp(`^${HEAVENS_SALT.from}$`, "u") })
      .dblclick();
    await page.keyboard.insertText(HEAVENS_SALT.to);
    await expect(digest).not.toHaveText(registeredDigest("heavens-river", 0), { timeout: OPEN_MS });
    await expect(page.getByTestId("metrics")).toContainText("Tick 0");
    await step(page, STEPS);
    const edited = await shownDigest(page);
    expect(edited).not.toBe(registeredDigest("heavens-river", STEPS));

    await page.getByRole("button", { exact: true, name: "Copy link" }).click();
    await expect.poll(async () => copiedLink(page)).toMatch(/#\/run\//u);
    const link = (await copiedLink(page)) ?? "";
    const { payload, third } = payloadOf(link);
    expect(payload).toMatchObject({
      b: expect.stringMatching(VERSION),
      d: EDIT_FORM,
      m: "heavens-river",
    });
    expect(third).toBeLessThanOrEqual(MAX_LINK_PAYLOAD_CHARACTERS);
    const state = await stateOf(link);
    expect(state.model.kind === "document" ? state.model.document.setup.salt : undefined).toBe(
      Number(HEAVENS_SALT.to),
    );
    expect(state.tick).toBe(STEPS);

    const opened = await openEach(baseURL, link, [HEAVENS_COMMENT, `.setup(${HEAVENS_SALT.to}`]);
    expect(
      Object.fromEntries(requested.map((name, index) => [name, opened[index]?.digest])),
    ).toEqual(Object.fromEntries(requested.map((name) => [name, edited])));
    for (const reopened of opened) {
      expect(reopened.lines).toEqual([
        expect.stringContaining(HEAVENS_COMMENT),
        expect.stringContaining(`.setup(${HEAVENS_SALT.to}`),
      ]);
    }
  },
);

test("refuses to copy a link of an edit too large for one, and says why", async ({ page }) => {
  await captureCopies(page);
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await shownDigest(page);
  await showOnly(page, "TypeScript");
  // Comments are part of the document, so the link would have to carry these, and letters with no repeat leave the edit longer than a link holds.
  await addLineAfter(page, "TypeScript", 'model("life")', noise());
  await page.getByRole("button", { exact: true, name: "Copy link" }).click();
  await expect(page.getByText(/too large to share as a link/u).first()).toBeVisible();
  expect(await copiedLink(page)).toBeUndefined();
});
