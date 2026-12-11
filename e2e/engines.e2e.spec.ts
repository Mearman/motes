import { build } from "esbuild";
import { expect, test } from "@playwright/test";
import { computeDigests } from "./digests.ts";

/**
 * The shipped code is bundled for the browser and run in the engine under test; every digest it publishes must equal the one Node computes from the same sources. Equal digests are equal IEEE bit patterns and equal serialised worlds, so a shared link opens to the same system in every engine.
 */
test("every digest of the core matches Node's", async ({ page }) => {
  const result = await build({
    bundle: true,
    entryPoints: ["e2e/entry.ts"],
    format: "iife",
    platform: "browser",
    target: "es2023",
    write: false,
  });
  const code = result.outputFiles[0]?.text;
  if (code === undefined) {
    throw new Error("the bundle produced no output");
  }
  await page.goto("about:blank");
  await page.addScriptTag({ content: code });
  const inBrowser: unknown = await page.evaluate("globalThis.motesDigests");
  expect(inBrowser).toEqual(computeDigests());
});
