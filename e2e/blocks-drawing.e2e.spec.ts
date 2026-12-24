import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** Run before the page's own scripts: records, at every change of the blocks workspace's host, whether it says it is being drawn and whether it is hidden or inert, so a check reads every state the draw passed through and not only the last. */
const RECORD_HOST_STATES = `
(() => {
  const states = [];
  Reflect.set(globalThis, "blocksHostStates", states);
  const read = (host) => ({
    drawing: host.getAttribute("data-drawing"),
    hidden: host.style.visibility === "hidden",
    inert: host.inert,
  });
  const watch = (host) => {
    states.push(read(host));
    new MutationObserver(() => {
      states.push(read(host));
    }).observe(host, { attributeFilter: ["data-drawing", "inert", "style"], attributes: true });
  };
  const find = () => document.querySelector('div[role="region"][aria-label="Block workspace"]');
  new MutationObserver((_, observer) => {
    const host = find();
    if (host !== null) {
      observer.disconnect();
      watch(host);
    }
  }).observe(document, { childList: true, subtree: true });
})();
`;
const MODEL = "#/model/flocking";
const WINDOW = { height: 900, width: 1440 } as const;
/** A lazily loaded page on a loaded machine is slow to open; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;

/** One state the host was seen in, as the page script reads it. */
interface HostState {
  readonly drawing: string | null;
  readonly hidden: boolean;
  readonly inert: boolean;
}

function isHostState(value: unknown): value is HostState {
  return (
    typeof value === "object" &&
    value !== null &&
    "drawing" in value &&
    "hidden" in value &&
    "inert" in value
  );
}

test("the blocks workspace says it is being drawn exactly while it is hidden and inert, and is whole once it says it is not", async ({
  page,
}) => {
  await page.setViewportSize(WINDOW);
  await page.addInitScript(RECORD_HOST_STATES);
  await page.goto(`/${MODEL}`);
  const host = page.locator('div[role="region"][aria-label="Block workspace"]');
  await expect(host).toHaveAttribute("data-drawing", "false", { timeout: PAGE_OPEN_MS });
  const seen: unknown = await page.evaluate("globalThis.blocksHostStates");
  const states = Array.isArray(seen) ? seen.filter(isHostState) : [];
  expect(states.length).toBeGreaterThan(1);
  for (const state of states) {
    // Hidden and inert exactly while drawing: a window where the blocks are hidden without the marker is the one a screenshot fell into.
    expect({ hidden: state.hidden, inert: state.inert }).toEqual(
      state.drawing === "true" ? { hidden: true, inert: true } : { hidden: false, inert: false },
    );
  }
  expect(states.at(-1)?.drawing).toBe("false");
  await expect(host.locator(".blocklyToolbox")).toBeVisible();
  await expect(
    host.locator(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas .blocklyBlock").first(),
  ).toBeVisible();
});
