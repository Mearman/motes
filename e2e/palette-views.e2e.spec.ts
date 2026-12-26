import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { viewFrame } from "./support/views.ts";
import type { View } from "./support/views.ts";

/** The windows a first visit opens the source in differently: at 1280 and 1440 the source beside the world shows the blocks alone, and at 1280 it has no room there for a second view, at 1920 the blocks and a code view. */
const WINDOWS = [
  { height: 800, width: 1280 },
  { height: 900, width: 1440 },
  { height: 1080, width: 1920 },
] as const;
/** Opening the model page and drawing its source on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long the palette is given to list the command asked for. */
const LIST_MS = 10_000;

/** What each command of the palette that picks the source's views must leave drawn: the views that are drawn, by their number, and whether the blocks are one. */
const COMMANDS = [
  { blocks: 1, code: 0, label: "Show the source as blocks" },
  { blocks: 0, code: 1, label: "Show the source as code" },
  { blocks: 1, code: 1, label: "Show the source as blocks and code side by side" },
] as const;

/** The two code views. */
const CODE_VIEWS: readonly View[] = ["TypeScript", "Python"];

/**
 * Runs a command from the palette by pressing its item, once the palette lists it.
 * @param page - The page.
 * @param label - The command's name.
 */
async function pressCommand(page: Page, label: string): Promise<void> {
  await page.keyboard.press("Control+K");
  const search = page.getByRole("textbox", { name: "Search commands and models" });
  await search.fill(label);
  // The command's whole name: "Show the source as blocks" is also the start of the name of the command that shows them beside code.
  const action = page.locator(".mantine-Spotlight-action", {
    hasText: new RegExp(`^${label}$`, "u"),
  });
  await expect(action).toHaveCount(1, { timeout: LIST_MS });
  await action.click();
  await expect(search).toBeHidden();
}

/**
 * How many views of the source are drawn, as the blocks and as code views.
 * @param page - The page.
 * @returns The number of block views and of code views.
 */
async function drawn(page: Page): Promise<{ readonly blocks: number; readonly code: number }> {
  const code = await Promise.all(CODE_VIEWS.map(async (view) => viewFrame(page, view).count()));

  return {
    blocks: await viewFrame(page, "Blocks").count(),
    code: code.reduce((sum, count) => sum + count, 0),
  };
}

for (const size of WINDOWS) {
  for (const command of COMMANDS) {
    test(`"${command.label}" shows those views of the source at ${String(size.width)} wide, and again from the other views`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto("/#/model/life");
      await expect(page.getByRole("region", { name: "Model editor" })).toHaveAttribute(
        "data-measured",
        "true",
        { timeout: OPEN_MS },
      );
      // Each of the commands in turn, ending on the one under test, so every command is run from the views another left.
      const others = COMMANDS.filter((other) => other !== command);
      await others.reduce(async (previous, other) => {
        await previous;
        await pressCommand(page, other.label);
      }, Promise.resolve());
      await pressCommand(page, command.label);
      await expect
        .poll(async () => drawn(page), { timeout: OPEN_MS })
        .toEqual({
          blocks: command.blocks,
          code: command.code,
        });
    });

    test(`"${command.label}" shows the source, with those views, when it is hidden at ${String(size.width)} wide`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto("/#/model/life");
      await expect(page.getByRole("region", { name: "Model editor" })).toHaveAttribute(
        "data-measured",
        "true",
        { timeout: OPEN_MS },
      );
      await page.keyboard.press("Control+Shift+E");
      await expect(page.getByRole("region", { name: "Model editor" })).toHaveCount(0);
      await pressCommand(page, command.label);
      await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
        timeout: OPEN_MS,
      });
      await expect
        .poll(async () => drawn(page), { timeout: OPEN_MS })
        .toEqual({
          blocks: command.blocks,
          code: command.code,
        });
    });
  }
}
