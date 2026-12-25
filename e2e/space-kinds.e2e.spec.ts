import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import type { SpaceKind } from "@mearman/motes-wasm";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import { TIERED_SOURCE } from "../test/support/tiered-program.ts";
import { storeLayout } from "./support/dock.ts";
import { violations } from "./support/axe.ts";
import { codeLink, RUN_PREFIX } from "./support/code-links.ts";
import { editedHeavensRiver } from "./support/edited-heavens-river.ts";
import { textProblems } from "./support/page-contrast.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** The window the desktop workbench is read in, with its side panel beside the world. */
const WINDOW = { height: 800, width: 1280 };
/** Opening a page and drawing its world on a loaded machine under a software renderer; this only guards against a hang. */
const DRAW_MS = 90_000;
/** Axe and the contrast walk over every view a page offers, with the inspector's page after them, on a loaded machine; this only guards against a hang. */
const SWEEP_MS = 240_000;

/** A page whose world has a space of one kind. */
interface SpacePage {
  /** What the check calls the page. */
  readonly name: string;
  /** The fragment that opens it. */
  readonly hash: string;
  /** What the inspector's Space row starts with. */
  readonly space: string;
  /** The view modes the page must offer, or none where it shows the slice with no switch. Every other mode its switch offers is checked too. */
  readonly views: readonly string[];
}

/**
 * The link to heavens-river's document with one edit, whose page builds its world from the document and shows it as the registered model's is shown.
 * @returns The fragment, starting with `#`.
 */
async function editedHeavensRiverLink(): Promise<string> {
  const text = await encodeState(
    {
      engine: ENGINE_MAJOR_VERSION,
      model: { document: await editedHeavensRiver(), id: "heavens-river", kind: "document" },
      seed: 1,
      tick: 0,
      values: {},
      view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
    },
    deflateCodec,
    diskTemplates,
  );

  return `${RUN_PREFIX}${text}`;
}

/** A page of every kind of space a world says it is on, more than one where the kind's pages offer different views. The type requires a page of every kind, so a kind added to the engine's union fails the type check until a page of it is given here. */
const SPACE_PAGES = {
  continuous: [
    {
      hash: "#/model/particles",
      name: "particles",
      space: "Continuous space, ",
      views: [],
    },
  ],
  cubic: [
    { hash: "#/model/life", name: "life", space: "Lattice, ", views: [] },
    { hash: "#/model/life-cubic", name: "life-cubic", space: "Lattice, ", views: ["3D", "Slice"] },
  ],
  geodesic: [
    {
      hash: "#/model/planet",
      name: "planet",
      space: "Geodesic sphere, ",
      views: ["Globe", "Map"],
    },
  ],
  hex: [
    { hash: "#/model/hex-trails", name: "hex-trails", space: "Hexagonal lattice, ", views: [] },
  ],
  network: [{ hash: "#/model/virus", name: "virus", space: "Network, ", views: [] }],
  orbitalSystem: [
    {
      hash: await codeLink("typescript", { source: TIERED_SOURCE }),
      name: "four tiers",
      space: "Orbital system",
      views: ["Orbital", "Slice"],
    },
  ],
  topopolis: [
    {
      hash: "#/model/heavens-river",
      name: "heavens-river",
      space: "Topopolis",
      views: ["Orbital", "Topopolis", "Slice"],
    },
    {
      hash: await editedHeavensRiverLink(),
      name: "edited heavens-river",
      space: "Topopolis",
      views: ["Orbital", "Topopolis", "Slice"],
    },
  ],
} as const satisfies Record<SpaceKind["kind"], readonly [SpacePage, ...SpacePage[]]>;

/**
 * Waits for the view shown to draw its world: a three-dimensional view counts its frames, and a slice has its picture's text alternative.
 * @param page - The page.
 */
async function drawn(page: Page): Promise<void> {
  await expect(
    page
      .locator('[data-testid="world-canvas"][data-frames]:not([data-frames="0"])')
      .or(page.getByRole("img", { name: / at tick \d+$/u }))
      .first(),
  ).toBeVisible({ timeout: DRAW_MS });
}

/**
 * Holds the page as it stands to axe and to the least contrast of its text and icons.
 * @param page - The page.
 * @param where - What is shown, for the report.
 */
async function sweep(page: Page, where: string): Promise<void> {
  await settleColours(page);
  expect(await violations(page), `axe, ${where}`).toEqual([]);
  expect(await textProblems(page), `contrast, ${where}`).toEqual([]);
}

/**
 * Shows a tab of the side panel.
 * @param page - The page.
 * @param name - The tab.
 * @returns The side panel.
 */
async function showTab(page: Page, name: "Inspector" | "Layers"): Promise<Locator> {
  const side = page.getByRole("region", { name: "Left panel" });
  await side.getByRole("tab", { exact: true, name }).click();

  return side;
}

/**
 * The view modes a page offers, once it offers those it must.
 * @param modes - The view mode switch.
 * @param required - The modes it must offer, or none where the page has no switch.
 * @returns Every mode it offers, by name.
 */
async function offeredViews(
  modes: Readonly<Locator>,
  required: readonly string[],
): Promise<readonly string[]> {
  if (required.length === 0) {
    await expect(modes).toHaveCount(0);

    return [];
  }
  await Promise.all(
    required.map(async (view) => {
      await expect(modes.getByRole("radio", { exact: true, name: view })).toBeAttached();
    }),
  );

  return (await modes.locator("label").allInnerTexts()).map((label) => label.trim());
}

for (const { hash, name, space, views } of Object.values(SPACE_PAGES).flat()) {
  for (const scheme of SCHEMES) {
    test(`the ${name} page passes axe and keeps its contrast in every view, and its inspector names the space, in the ${scheme} scheme`, async ({
      page,
    }) => {
      test.setTimeout(SWEEP_MS);
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WINDOW);
      // Below the world the source shows its code. Beside it, it would show its blocks, which are the same in every view of the world and of which a large program has thousands of parts, each read again by every sweep.
      await storeLayout(page, {
        active: { bottom: "source" },
        bottomOpen: true,
        placement: { source: "bottom" },
      });
      await page.goto(`/${hash}`);
      await drawn(page);
      await showTab(page, "Layers");
      const modes = page.getByRole("radiogroup", { name: "View mode" });
      const offered = await offeredViews(modes, views);
      if (offered.length === 0) {
        await sweep(page, "the only view");
      }
      await offered.reduce<Promise<void>>(async (previous, view) => {
        await previous;
        await modes.getByText(view, { exact: true }).click();
        await expect(modes.getByRole("radio", { exact: true, name: view })).toBeChecked();
        await drawn(page);
        await sweep(page, `the ${view} view`);
      }, Promise.resolve());
      const side = await showTab(page, "Inspector");
      const row = side.getByRole("row").filter({
        has: page.getByRole("rowheader", { exact: true, name: "Space" }),
      });
      await expect(row.getByRole("cell").last()).toHaveText(new RegExp(`^${space}`, "u"));
      await sweep(page, "the inspector");
    });
  }
}
