import { describe, expect, it } from "vitest";
import { blocksVerdict } from "../../e2e/support/blocks-whole.ts";
import type { BlocksHost, BlocksSnapshot } from "../../e2e/support/blocks-whole.ts";

/** A blocks workspace that is whole: drawn, shown, taking input and carrying its toolbox. */
const WHOLE: BlocksHost = {
  blocks: 12,
  drawing: "false",
  inert: false,
  toolbox: true,
  visibility: "visible",
};

function snapshot(hosts: readonly BlocksHost[], measured = true): BlocksSnapshot {
  return { editors: [{ measured, shown: true }], hosts };
}

describe("the verdict on whether the blocks are whole enough to photograph", () => {
  it("accepts a workspace that is drawn, shown, taking input and carrying its toolbox", () => {
    expect(blocksVerdict(snapshot([WHOLE]))).toEqual({ whole: true });
  });

  it("waits while the source editor has not been measured, as no view is drawn until it has", () => {
    expect(blocksVerdict(snapshot([], false)).whole).toBe(false);
  });

  it("ignores an editor that is not shown, as on a phone where the model pane covers it and no view is drawn", () => {
    expect(blocksVerdict({ editors: [{ measured: false, shown: false }], hosts: [] })).toEqual({
      whole: true,
    });
  });

  it("accepts an editor that shows no blocks, as the code drawn in their place is the whole view", () => {
    expect(blocksVerdict(snapshot([]))).toEqual({ whole: true });
  });

  it("waits while the stepped draw is in progress, whatever else the workspace holds", () => {
    expect(blocksVerdict(snapshot([{ ...WHOLE, drawing: "true" }])).whole).toBe(false);
    // The first screen is shown and takes input, and the hats below it are still to come.
    expect(blocksVerdict(snapshot([{ ...WHOLE, drawing: "rest" }])).whole).toBe(false);
  });

  it("waits for a workspace that has not yet said it is drawn or being drawn", () => {
    expect(blocksVerdict(snapshot([{ ...WHOLE, drawing: null }])).whole).toBe(false);
  });

  it("refuses a workspace that is hidden or inert even when it says it is drawn", () => {
    expect(blocksVerdict(snapshot([{ ...WHOLE, visibility: "hidden" }])).whole).toBe(false);
    expect(blocksVerdict(snapshot([{ ...WHOLE, inert: true }])).whole).toBe(false);
  });

  it("refuses a workspace with no drawn block or no toolbox", () => {
    expect(blocksVerdict(snapshot([{ ...WHOLE, blocks: 0 }])).whole).toBe(false);
    expect(blocksVerdict(snapshot([{ ...WHOLE, toolbox: false }])).whole).toBe(false);
  });

  it("names why it refused, so a failed wait says what was missing", () => {
    const verdict = blocksVerdict(snapshot([{ ...WHOLE, blocks: 0 }]));
    expect(verdict.whole).toBe(false);
    expect("reason" in verdict ? verdict.reason : "").toMatch(/block/u);
  });

  it("needs every workspace on the page whole, not the first", () => {
    expect(blocksVerdict(snapshot([WHOLE, { ...WHOLE, drawing: "true" }])).whole).toBe(false);
  });
});
