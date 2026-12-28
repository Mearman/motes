import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { CODE_TICKS, codeLink } from "./support/code-links.ts";
import { settleColours } from "./support/settle.ts";
import { violations } from "./support/axe.ts";
import { textProblems } from "./support/page-contrast.ts";

const SCHEMES = ["light", "dark"] as const;
/** A window wide enough for the source and the side panel beside the world. */
const WINDOW = { height: 1080, width: 1920 };
/** Opening the page and building its world on a loaded machine; this only guards against a hang. */
const DRAW_MS = 90_000;
/** Both models' pictures and their readings, on a loaded machine; this only guards against a hang. */
const SWEEP_MS = 240_000;
/** The cells of the models' lattice, across and down. */
const SIDE = 4;

/** A model of a lattice of patches with no layer of them. Both are outside the block dialect, which binds every kind to a name, so the page waits for Run as it does for any code a link brings. */
const BARE_SOURCE = `import { model, u8 } from "@mearman/motes-wasm/model";

const m = model("bare");
const a = m.tier("a");
a.torus([${String(SIDE)}, ${String(SIDE)}], "moore");
a.patches("p", { mark: u8(1) });

export const build = m.build;
`;

/** The same with a walker on it, which has an agent layer. */
const WALKER_SOURCE = `import { centreOf, f64, model, spawn, u8 } from "@mearman/motes-wasm/model";

const m = model("walker");
const a = m.tier("a");
a.torus([${String(SIDE)}, ${String(SIDE)}], "moore");
a.patches("p", { mark: u8(1) });
const walker = a.agents("walker", { steps: f64(0) });
a.setup(1, () => {
  spawn(walker, {}, centreOf(0));
});
m.agentLayer(walker, "Walkers", { class: 1 });

export const build = m.build;
`;

const MODELS = [
  { agents: undefined, label: "Cells", source: BARE_SOURCE },
  { agents: "Walkers: 1 of 1 shown.", label: "Cells under Walkers", source: WALKER_SOURCE },
] as const;

for (const scheme of SCHEMES) {
  test(`models with no cell layer are drawn, stepped and inspected, in the ${scheme} scheme`, async ({
    page,
  }) => {
    test.setTimeout(SWEEP_MS);
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    await MODELS.reduce<Promise<void>>(async (previous, { agents, label, source }) => {
      await previous;
      // A link differs from the last in its fragment alone, which would not load the page again.
      await page.goto("about:blank");
      await page.goto(`/${await codeLink("typescript", { source })}`);
      await page
        .getByRole("region", { name: "Model source" })
        .getByRole("button", { exact: true, name: "Run the code" })
        .click({ timeout: DRAW_MS });
      const picture = page.getByRole("img", {
        exact: true,
        name: `${label} at tick ${String(CODE_TICKS)}`,
      });
      await expect(picture).toBeVisible({ timeout: DRAW_MS });
      await expect(picture).toHaveAttribute("width", String(SIDE));
      await expect(picture).toHaveAttribute("height", String(SIDE));
      await expect(
        page.getByRole("alert").filter({ hasText: /The model (?:stopped|did not start)/u }),
      ).toHaveCount(0);
      if (agents !== undefined) {
        await expect(page.getByRole("img", { exact: true, name: agents })).toBeVisible();
      }
      const box = await picture.boundingBox();
      if (box === null) {
        throw new Error("the picture has no box");
      }
      // The middle of the first cell.
      await picture.click({
        position: { x: box.width / SIDE / 2, y: box.height / SIDE / 2 },
      });
      await expect(page.getByTestId("inspector-readout")).toHaveText("Cell 0 at (0, 0)");
      const side = page.getByRole("region", { name: "Left panel" });
      await side.getByRole("tab", { exact: true, name: "Layers" }).click();
      await expect(side.getByText("No layer shows these patches")).toBeVisible();
      await expect(side.getByRole("checkbox", { name: "Walkers" })).toHaveCount(
        agents === undefined ? 0 : 1,
      );
      await page
        .getByRole("toolbar", { name: "Run controls" })
        .getByRole("button", { name: "Step" })
        .click();
      await expect(
        page.getByRole("img", { exact: true, name: `${label} at tick ${String(CODE_TICKS + 1)}` }),
      ).toBeVisible();
      await settleColours(page);
      expect(await violations(page), `axe, ${label}`).toEqual([]);
      expect(await textProblems(page), `contrast, ${label}`).toEqual([]);
    }, Promise.resolve());
    expect(errors).toEqual([]);
  });
}
