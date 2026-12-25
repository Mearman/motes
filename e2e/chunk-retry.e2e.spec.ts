import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** The model whose template document fails to load once. */
const MODEL = "light-competition";

// The service worker answers the page's requests out of the route's sight, so the page goes without one.
test.use({ serviceWorkers: "block" });

test("a model's template whose request fails once is loaded by the source panel's Try again", async ({
  page,
}) => {
  let requests = 0;
  await page.route(`**/assets/${MODEL}-*.js`, async (route) => {
    requests += 1;
    await (requests === 1 ? route.abort() : route.continue());
  });
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`/#/model/${MODEL}`);
  const stopped = page.getByRole("alert").filter({ hasText: "The editor stopped" });
  await expect(stopped).toBeVisible();
  await stopped.getByRole("button", { name: "Try again" }).click();
  await expect(stopped).toBeHidden();
  await expect(page.locator(`[data-document="${MODEL}"][data-ready="true"]`)).toBeAttached();
});
