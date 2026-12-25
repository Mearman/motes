import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION, fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import { FAILING_STEPS, failingModel, FAILS_AFTER } from "../test/support/failing-models.ts";
import { codeLink, RUN_PREFIX } from "./support/code-links.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { showOnly, showView, viewFrame } from "./support/views.ts";

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const SEED = 7;
const TICK = 12;
const VALUES = { density: 0.25, size: 24 };
/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes. */
const PYTHON_START_MS = 180_000;

/** How many rules stand before the one that fails, enough that the Python does not open with it in sight. */
const FAR = 60;
/** A phone, where the views of the source are shown one at a time. */
const PHONE = { height: 812, width: 375 };

/** The digest of the registered model's world where the link opens the stage. */
function stageDigest(): string {
  using world = createModelWorld("life", VALUES, SEED);
  world.run(TICK);

  return fnv1a64(world.serialise());
}

/**
 * Opens a page on its Python view.
 * @param page - The page.
 * @param address - The page's address.
 */
async function openPython(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({
    timeout: PYTHON_START_MS,
  });
  await showOnly(page, "Python");
}

/** The address of the registered model at the seed, the tick and the values above. */
async function lifeAddress(): Promise<string> {
  const link = await encodeState(
    {
      engine: ENGINE_MAJOR_VERSION,
      model: { id: "life", kind: "id" },
      seed: SEED,
      tick: TICK,
      values: VALUES,
      view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
    },
    deflateCodec,
    diskTemplates,
  );

  return `./${RUN_PREFIX}${link}`;
}

test("checks a model's Python against the stage at its seed, values and tick, and again after an edit", async ({
  page,
}, info) => {
  test.setTimeout(PYTHON_START_MS);
  await openPython(page, await lifeAddress());
  const python = viewFrame(page, "Python");
  const form = python.getByRole("form", { name: "Run in Python" });
  const check = form.getByRole("button", { name: "Check in Python" });
  const outcome = form.getByRole("status");
  await check.click();
  await expect(outcome).toHaveText(
    `Same world as the stage at tick ${String(TICK)} (digest ${stageDigest()})`,
    { timeout: PYTHON_START_MS },
  );
  await settleColours(page);
  mkdirSync(SCREENSHOTS, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOTS, `${info.project.name}-python-check.png`) });

  // Text that is refused stands for no document, so there is nothing on the stage to check it against.
  const code = python.getByRole("textbox", { name: "Python" });
  await code.press("ControlOrMeta+Home");
  await page.keyboard.insertText("(");
  await expect(check).toBeDisabled();
  await expect(outcome).toBeEmpty();
  await page.keyboard.press("Backspace");
  await expect(check).toBeEnabled();

  // While another view holds the refused text, the Python is the model accepted last, so checking it would say nothing of the edit.
  await showOnly(page, "TypeScript");
  await viewFrame(page, "TypeScript")
    .getByRole("textbox", { name: "TypeScript" })
    .press("ControlOrMeta+Home");
  await page.keyboard.insertText("(");
  await showOnly(page, "Python");
  await expect(check).toBeDisabled();
  await expect(python.locator('[data-note="locked"]')).toContainText(
    "The TypeScript holds an edit",
  );
});

test("marks the line of an exception a model raises when it is run in Python", async ({ page }) => {
  test.setTimeout(PYTHON_START_MS);
  // The stage opens before the tick the rule fails at, so only the run in Python meets it.
  await openPython(
    page,
    `./${await codeLink("typescript", { source: failingModel("rule", FAR), tick: 0 })}`,
  );
  const python = viewFrame(page, "Python");
  const form = python.getByRole("form", { name: "Run in Python" });
  await form.getByLabel("Ticks").fill(String(FAILS_AFTER + 1));
  await form.getByRole("button", { name: "Run in Python" }).click();
  await expect(form.getByRole("status")).toHaveText("ValueError: pick needs a non-empty list", {
    timeout: PYTHON_START_MS,
  });
  const marked = python.locator(".cm-line:has(.cm-lintRange-error)");
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText(FAILING_STEPS.rule.replace("let ", "").replace(";", ""));
  await expect(marked).toBeInViewport();
});

test("keeps what a check found while another view is shown on a phone, and takes it away once the stage builds another world", async ({
  page,
}) => {
  test.setTimeout(PYTHON_START_MS);
  await page.setViewportSize(PHONE);
  await page.goto(await lifeAddress());
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({
    timeout: PYTHON_START_MS,
  });
  const show = page.getByRole("radiogroup", { name: "Show" });
  await show.getByText("Source", { exact: true }).click();
  await showOnly(page, "Python");
  const outcome = viewFrame(page, "Python")
    .getByRole("form", { name: "Run in Python" })
    .getByRole("status");
  await page.getByRole("button", { name: "Check in Python" }).click();
  const found = `Same world as the stage at tick ${String(TICK)} (digest ${stageDigest()})`;
  await expect(outcome).toHaveText(found, { timeout: PYTHON_START_MS });
  await showView(page, "TypeScript");
  await expect(outcome).toHaveCount(0);
  await showView(page, "Python");
  await expect(outcome).toHaveText(found);

  await show.getByText("World", { exact: true }).click();
  await page.getByRole("button", { name: "Reroll the seed" }).click();
  await show.getByText("Source", { exact: true }).click();
  await expect(outcome).toBeEmpty();
});
