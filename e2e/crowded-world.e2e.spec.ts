import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least size the sugarscape declares, in `src/models/documents/sugarscape.json`: its default agents crowd so small a landscape that some agent sees no patch free of others. */
const LEAST_SIZE = 8;

test("the sugarscape at its least size steps when its agents crowd the landscape", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/model/sugarscape");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.getByRole("textbox", { name: "size" }).fill(String(LEAST_SIZE));
  // The world is rebuilt once the parameters settle, and a step sent before its first frame is not taken.
  await expect(page.getByRole("img", { name: / at tick 0$/u })).toHaveAttribute(
    "width",
    String(LEAST_SIZE),
    { timeout: OPEN_MS },
  );
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Step" })
    .click();
  await expect(page.getByTestId("metrics")).toContainText("Tick 1");
  await expect(page.getByRole("img", { name: / at tick 1$/u })).toBeVisible();
});
