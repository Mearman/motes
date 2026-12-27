import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { sceneStyleOf } from "../src/web/index.ts";
import { violations } from "./support/axe.ts";
import { CONTRAST_HELPERS } from "./support/page-contrast.ts";
import { storeLayout } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** A phone and a wide desktop: the segment controls and the camera tools are laid out differently at each. */
const WINDOWS = [
  { height: 812, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The least contrast of a graphical object against what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;
/** A frame of the 3D view on a loaded machine under a software renderer; this only guards against a hang. */
const FRAME_MS = 60_000;
/** A click on the page while it draws the 3D view, which it takes only between two frames: a software renderer holds the page for each, so the click may wait for the frame being drawn and the one after it. */
const CLICK_MS = 2 * FRAME_MS;
/** How long the page is given to say what a press opened, before the crosshair is moved on. */
const SAID_MS = 500;
/** The least number of CSS pixels each patrol's mark changes, on average, where it is drawn over the bodies: a little over half of the filled disc of a mark seven pixels across, since the marks at neighbouring docks overlap. */
const MARK_PIXELS = 20;
/** The least sum of the differences of a pixel's red, green and blue that counts as a change: above what the edge of a mark differs by between two drawings of the same frame. */
const CHANGE_MIN = 30;

/**
 * The pixels two pictures of the same size differ in.
 * @param page - The page, whose browser decodes the pictures.
 * @param pictures - The two pictures, as PNG files.
 * @returns The count.
 */
async function changedPixels(page: Page, pictures: readonly [Buffer, Buffer]): Promise<number> {
  const sources = pictures.map((picture) => `data:image/png;base64,${picture.toString("base64")}`);
  // The tests are type-checked without the DOM's types, so the page-side code is source text. Every pixel is four bytes: red, green, blue and alpha.
  const changed: unknown = await page.evaluate(`(async () => {
    const [before, after] = await Promise.all(${JSON.stringify(sources)}.map(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    }));
    if (before.width !== after.width || before.height !== after.height) {
      throw new Error("the pictures are not of one size");
    }
    let changed = 0;
    for (let at = 0; at < before.data.length; at += 4) {
      const difference = [0, 1, 2].reduce((sum, channel) => sum + Math.abs(before.data[at + channel] - after.data[at + channel]), 0);
      if (difference > ${String(CHANGE_MIN)}) {
        changed += 1;
      }
    }
    return changed;
  })()`);

  return Number(changed);
}

/**
 * Every colour the orbital and topopolis views draw with in a scheme, by name, as red, green, blue and alpha bytes.
 * @param scheme - The colour scheme.
 * @returns The colours.
 */
function sceneColours(scheme: (typeof SCHEMES)[number]): Record<string, readonly number[]> {
  const { orbital, topopolis } = sceneStyleOf(scheme);

  return {
    ...Object.fromEntries(
      Object.entries(orbital.colours).map(([name, colour]) => [`orbital ${name}`, colour]),
    ),
    ...Object.fromEntries(
      orbital.strandColours.map((colour, index) => [`orbital strand ${String(index)}`, colour]),
    ),
    ...Object.fromEntries(
      Object.entries(topopolis).map(([name, colour]) => [`topopolis ${name}`, colour]),
    ),
  };
}

// The view mode and the segment controls are in the side panel's Layers tab; these checks open it there, as a returning visitor who left it there would.
test.beforeEach(async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
});

/**
 * Opens Heaven's River in a mode, in a scheme and a window, once its first frame is drawn.
 * @param page - The page.
 * @param scheme - The colour scheme.
 * @param window - The window.
 * @param mode - The view mode to show.
 */
async function open(
  page: Page,
  scheme: (typeof SCHEMES)[number],
  window: (typeof WINDOWS)[number],
  mode: "Orbital" | "Topopolis",
): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize(window);
  await page.goto("/#/model/heavens-river");
  const canvas = page.getByTestId("world-canvas");
  await expect(canvas).toHaveAttribute("data-frames", /^[1-9]\d*$/u, { timeout: FRAME_MS });
  if (mode === "Topopolis") {
    await page
      .getByRole("radiogroup", { name: "View mode" })
      .getByText("Topopolis", { exact: true })
      .click({ timeout: CLICK_MS });
    // On a phone the segment controls are in the Layers tab, which is not the one shown first.
    const layers = page.getByRole("tab", { exact: true, name: "Layers" });
    if ((await layers.getAttribute("aria-selected")) !== "true") {
      await layers.click();
    }
    await expect(page.getByRole("region", { name: /^Topopolis segment/u })).toBeVisible();
  }
  await settleColours(page);
}

test("opening a segment of Heaven's River from the keyboard says which one is open", async ({
  page,
}) => {
  await open(page, "light", WINDOWS[1], "Orbital");
  const canvas = page.getByTestId("world-canvas");
  await canvas.focus();
  const said = page
    .getByRole("alert")
    .filter({ hasText: /^Segment [\d,]+ of the ring is open\.$/u });
  // The ring goes round the star at the middle, so a crosshair taken outwards from there comes to it.
  await expect(async () => {
    await canvas.press("Shift+ArrowRight");
    await canvas.press("Enter");
    await expect(said).toBeVisible({ timeout: SAID_MS });
  }).toPass({ timeout: FRAME_MS });
  await expect(canvas).toHaveAccessibleName(/^Topopolis view/u);
});

test("the orbital view of Heaven's River draws the patrols among the bodies, and their switch takes them away", async ({
  page,
}) => {
  await open(page, "light", WINDOWS[1], "Orbital");
  const canvas = page.getByTestId("world-canvas");
  await expect(canvas).toHaveAttribute("data-agents", /^[1-9]\d*$/u, { timeout: FRAME_MS });
  const patrols = Number(await canvas.getAttribute("data-agents"));
  const shown = await canvas.screenshot({ scale: "css", timeout: FRAME_MS });
  await page.getByRole("checkbox", { name: /^Boojum Patrols/u }).uncheck({ timeout: CLICK_MS });
  await expect(canvas).toHaveAttribute("data-agents", "0", { timeout: FRAME_MS });
  const hidden = await canvas.screenshot({ scale: "css", timeout: FRAME_MS });
  // The patrols start at the docks, so a mark drawn behind the bodies there is in the count of agents and not in the picture.
  expect(await changedPixels(page, [shown, hidden])).toBeGreaterThanOrEqual(patrols * MARK_PIXELS);
});

for (const scheme of SCHEMES) {
  test(`every colour of the orbital and topopolis scenes stands out from the stage in the ${scheme} scheme`, async ({
    page,
  }) => {
    await open(page, scheme, WINDOWS[1], "Orbital");
    const failures: unknown = await page.evaluate(`(() => {
      ${CONTRAST_HELPERS}
      const holder = document.createElement("span");
      holder.style.color = "var(--motes-stage)";
      document.body.append(holder);
      const stage = rgba(getComputedStyle(holder).color);
      holder.remove();
      return Object.entries(${JSON.stringify(sceneColours(scheme))})
        .map(([name, [r, g, b, a]]) => [name, ratio(drawn([r, g, b, a / 255], stage), stage)])
        .filter(([, found]) => found < ${String(NON_TEXT_MIN)})
        .map(([name, found]) => name + " is " + found.toFixed(2) + " against the stage");
    })()`);
    expect(failures).toEqual([]);
  });

  for (const window of WINDOWS) {
    for (const mode of ["Orbital", "Topopolis"] as const) {
      test(`the ${mode.toLowerCase()} view of Heaven's River passes axe, keeps its text whole and does not scroll at ${String(window.width)} wide in the ${scheme} scheme`, async ({
        page,
      }) => {
        await open(page, scheme, window, mode);
        expect(await violations(page)).toEqual([]);
        expect(
          Number(
            await page.evaluate(
              "document.documentElement.scrollHeight - document.documentElement.clientHeight",
            ),
          ),
        ).toBeLessThanOrEqual(0);
        expect(
          Number(
            await page.evaluate(
              "document.documentElement.scrollWidth - document.documentElement.clientWidth",
            ),
          ),
        ).toBeLessThanOrEqual(0);
      });
    }
  }
}
