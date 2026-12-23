import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { decodeState, deflateCodec } from "../../src/web/index.ts";
import type { ViewerState } from "../../src/web/index.ts";
import { diskTemplates } from "../../test/support/documents.ts";
import { RUN_PREFIX } from "./code-links.ts";
import { viewFrame } from "./views.ts";
import type { View } from "./views.ts";

/** Opening the model page and rebuilding the world from a printed program on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
const DIGEST = /^[0-9a-f]{16}$/u;
/** The salt the edit gives the Game of Life's setup, which seeds its first state differently from the template's. */
export const NEW_SALT = 4242;
/** The template's salt and the edited one as both code views print them, in lower case hex. */
export const PRINTED_SALT = { from: "0x2a2a", to: "0x1092" };

/**
 * The state a link holds, read with the library's own decoder.
 * @param link - The link.
 * @returns The state.
 */
export async function stateOf(link: string): Promise<ViewerState> {
  const { hash } = new URL(link);
  if (!hash.startsWith(RUN_PREFIX)) {
    throw new Error(`the link ${link} holds no run`);
  }

  return decodeState(hash.slice(RUN_PREFIX.length), deflateCodec, diskTemplates);
}

/**
 * The snapshot digest a page shows once its world is built.
 * @param page - The viewer.
 * @returns The digest.
 */
export async function shownDigest(page: Page): Promise<string> {
  const output = page.getByRole("status", { name: "Snapshot digest" });
  await expect(output).toHaveText(DIGEST, { timeout: OPEN_MS });

  return (await output.textContent()) ?? "";
}

/**
 * Changes the setup's salt in one view of the editor, as a user would there.
 * @param page - The model's page, with the view shown alone.
 * @param view - The view.
 */
export async function editSalt(page: Page, view: View): Promise<void> {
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
