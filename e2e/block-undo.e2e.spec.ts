import { expect, test } from "@playwright/test";
import { addLineAfter, viewFrame } from "./support/views.ts";

/** Opening the model page and drawing the blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A window wide enough for the editor beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** The setup's salt the block edit gives the Game of Life. */
const NEW_SALT = 4242;
/** The base the printed program writes a setup's salt in. */
const HEXADECIMAL = 16;
/** The menu item that docks the source as a tab beside the world, where the three views fit side by side. */
const DOCK_AS_TAB = "As a tab beside the world";

test("a code edit keeps the undo of an edit made in the blocks", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await page.getByRole("button", { name: "Dock the source" }).click({ timeout: OPEN_MS });
  await page.getByRole("menuitem", { name: DOCK_AS_TAB }).click();
  const blocks = viewFrame(page, "Blocks");
  const typescript = viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" });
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
  await input.fill(String(NEW_SALT));
  await input.press("Enter");
  await expect(salt).toHaveText(String(NEW_SALT));
  // The edit reaches the code once it has settled; the blocks stay drawn throughout, so the undo history is theirs alone.
  await expect(typescript).toContainText(`0x${NEW_SALT.toString(HEXADECIMAL)}`);
  // An edit in the code to a hat other than the setup's: the model's, which holds its parameters.
  await addLineAfter(
    page,
    "TypeScript",
    'life.integer("size"',
    'const gusts = life.integer("gusts", { initial: 3, min: 1, max: 9 });',
  );
  await expect(blocks.locator(".blocklyText", { hasText: "gusts" }).first()).toBeAttached({
    timeout: OPEN_MS,
  });
  // Only the hat the code changed was drawn again, so the undo of the edit made in the blocks is still there.
  await blocks.getByRole("button", { name: "Undo" }).click();
  await expect(salt).toHaveText(original);
  // The undo took back the salt and nothing else: the parameter the code added is still in the program.
  await expect(typescript).toContainText("gusts");
  await expect(typescript).toContainText("0x2a2a");
});
