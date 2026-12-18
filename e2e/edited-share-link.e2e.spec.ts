import { chromium, expect, firefox, webkit } from "@playwright/test";
import { diagnosedIn, observe, test } from "./support/stall-diagnostics.ts";
import type { BrowserType, Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { decodeState, deflateCodec, fnv1a64 } from "../src/web/index.ts";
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
/** The browser engines the link is opened in, by Playwright's name for each, as `MOTES_BROWSERS` limits them. */
const ENGINES: Readonly<Record<string, BrowserType>> = { chromium, firefox, webkit };
const requested = (process.env.MOTES_BROWSERS ?? Object.keys(ENGINES).join(",")).split(",");
/** How long a page of the code view is given to be drawn before the next is asked for. */
const PAGE_MS = 1000;
/** Where the page's copy of the link is kept, in place of the clipboard, which Playwright can read in Chromium only. */
const COPIED = "motesCopiedLink";

/**
 * The digest of the registered Game of Life's world, which the stage shows until the document is edited.
 * @param ticks - The ticks run from the start.
 * @returns The digest.
 */
function registeredDigest(ticks: number): string {
  using world = createModelWorld("life", {}, SEED);
  world.run(ticks);

  return fnv1a64(world.serialise());
}

/**
 * Keeps what the page copies to the clipboard where the check can read it in every engine.
 * @param page - The page, before it navigates.
 */
async function captureCopies(page: Page): Promise<void> {
  await page.addInitScript((key: string) => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text: string): Promise<void> => {
        Reflect.set(window, key, text);

        return Promise.resolve();
      },
    });
  }, COPIED);
}

/**
 * The last link the page copied.
 * @param page - The page.
 * @returns The link, or undefined while none has been copied.
 */
async function copiedLink(page: Page): Promise<string | undefined> {
  const copied: unknown = await page.evaluate((key: string): unknown => Reflect.get(window, key), COPIED);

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

  return decodeState(hash.slice(PREFIX.length), deflateCodec);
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
  readonly typescript: string;
}

/**
 * Opens a link in a fresh browser of an engine, with nothing kept from the page that copied it, and reads the world's digest and the TypeScript the editor shows.
 * @param name - Playwright's name for the engine.
 * @param baseURL - The address the app is served at.
 * @param link - The link.
 * @returns The digest and the TypeScript.
 */
async function openIn(name: string, baseURL: string, link: string): Promise<Reopened> {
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
      const typescript =
        (await viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" }).textContent()) ??
        "";

      return { digest, typescript };
    });
  } finally {
    await browser.close();
  }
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
      await expect(digest).toHaveText(registeredDigest(0), { timeout: OPEN_MS });
      await showOnly(page, view);
      await editSalt(page, view);
      // The world is built again from the edited document, at tick 0: no longer the registered model's.
      await expect(digest).not.toHaveText(registeredDigest(0), { timeout: OPEN_MS });
      await expect(page.getByTestId("metrics")).toContainText("Tick 0");
      await step(page, STEPS);
      const edited = await shownDigest(page);
      expect(edited).not.toBe(registeredDigest(STEPS));

      await page.getByRole("button", { exact: true, name: "Copy link" }).click();
      await expect.poll(async () => copiedLink(page)).toMatch(/#\/run\//u);
      const link = (await copiedLink(page)) ?? "";
      const state = await stateOf(link);
      expect(state.model.kind).toBe("document");
      expect(state.model.kind === "document" ? state.model.document.setup.salt : undefined).toBe(
        NEW_SALT,
      );
      expect(state.tick).toBe(STEPS);

      const opened = await Promise.all(
        requested.map(async (name) => openIn(name, baseURL, link)),
      );
      expect(
        Object.fromEntries(requested.map((name, index) => [name, opened[index]?.digest])),
      ).toEqual(Object.fromEntries(requested.map((name) => [name, edited])));
      for (const reopened of opened) {
        expect(reopened.typescript).toContain(`.setup(${PRINTED_SALT.to}`);
      }
    },
  );
}

test("refuses to copy a link of an edit too large for one, and says why", async ({ page }) => {
  await captureCopies(page);
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/heavens-river");
  await shownDigest(page);
  await showOnly(page, "TypeScript");
  // A comment is part of the document, so it is an edit the link would have to carry; the template is already longer than a link holds.
  // The model's line is below a long import, past the lines the code view draws, so the view is paged down until it is drawn.
  const editor = viewFrame(page, "TypeScript");
  const modelLine = editor.locator(".cm-line").filter({ hasText: 'model("heavens-river")' });
  await editor.locator(".cm-line").first().click();
  await expect(async () => {
    await page.keyboard.press("PageDown");
    await expect(modelLine).toHaveCount(1, { timeout: PAGE_MS });
  }).toPass();
  await addLineAfter(page, "TypeScript", 'model("heavens-river")', "// An edit.");
  await page.getByRole("button", { exact: true, name: "Copy link" }).click();
  await expect(page.getByText(/too large to share as a link/u).first()).toBeVisible();
  expect(await copiedLink(page)).toBeUndefined();
});
