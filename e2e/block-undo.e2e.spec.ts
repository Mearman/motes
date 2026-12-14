import { expect, test } from "@playwright/test";
import { addLineAfter, showOnly, viewFrame } from "./support/views.ts";

/** Opening the model page and drawing the blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A window wide enough for the editor beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** The setup's salt the block edit gives the Game of Life. */
const NEW_SALT = "4242";
/** The setup's salt as the Game of Life declares it. */
const SALT = "0x2a2a";

test("a code edit keeps the undo of an edit made in the blocks", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await showOnly(page, "Blocks");
  const blocks = viewFrame(page, "Blocks");
  // The setup hat's own field, its salt, apart from the fields of the steps it holds.
  const salt = blocks.locator('[id^="b/setup_field"].blocklyEditableField');
  const input = page.locator(".blocklyHtmlInput");
  await expect(salt).toBeVisible({ timeout: OPEN_MS });
  const original = await salt.textContent();
  if (original === null) {
    throw new Error("the setup's salt shows no text");
  }
  await expect
    .poll(async () => {
      await salt.click();

      return input.isVisible();
    })
    .toBe(true);
  await input.fill(NEW_SALT);
  await input.press("Enter");
  await expect(salt).toHaveText(NEW_SALT);
  // An edit in the code, to a hat other than the setup's: the model's, which holds its parameters.
  await showOnly(page, "TypeScript");
  const typescript = viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" });
  await expect(typescript).toContainText(`0x${Number(NEW_SALT).toString(16)}`);
  await addLineAfter(
    page,
    "TypeScript",
    'life.integer("size"',
    'const gusts = life.integer("gusts", { initial: 3, min: 1, max: 9 });',
  );
  await expect(typescript).toContainText("gusts");
  // The blocks drew only the hat the code changed, so the undo of the edit made in them is still there.
  await showOnly(page, "Blocks");
  await blocks.getByRole("button", { name: "Undo" }).click();
  await expect(salt).toHaveText(original);
  // The code edit is still in the document: the undo took back the salt and nothing else.
  await showOnly(page, "TypeScript");
  await expect(typescript).toContainText("gusts");
  await expect(typescript).toContainText(SALT);
});
