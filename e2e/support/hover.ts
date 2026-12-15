import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** How long one entry of the pointer waits for what it should open before the pointer leaves and enters again. */
const ENTRY_TRY_MS = 2000;
/** Gives up on a control the pointer cannot make open anything, which would be a defect worth failing on; it only guards against a hang. */
const ENTRY_HANG_GUARD_MS = 60_000;
/** Where the pointer rests between entries: the page's corner, where no control is. */
const AWAY = { x: 0, y: 0 };

/**
 * Puts the pointer on a control until what hovering it opens is shown. A pointer that arrives while the page is still laying out can be reported to a control that is then no longer under it, so the control never sees it enter and nothing opens; the pointer then leaves and enters again, which is what a person does.
 * @param page - The page.
 * @param target - The control to hover.
 * @param opened - What hovering it opens, which is waited for.
 */
export async function hoverUntilShown(
  page: Page,
  target: Readonly<Locator>,
  opened: Readonly<Locator>,
): Promise<void> {
  await expect(async () => {
    await page.mouse.move(AWAY.x, AWAY.y);
    await target.hover();
    await expect(opened).toBeVisible({ timeout: ENTRY_TRY_MS });
  }).toPass({ timeout: ENTRY_HANG_GUARD_MS });
}
