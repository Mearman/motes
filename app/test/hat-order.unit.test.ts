import { describe, expect, it } from "vitest";
import { HAT_ORDER } from "../src/blocks/hat-order.ts";
import { OUTPUTS_TYPE } from "../src/blocks/plan.ts";
import { SPECS_BY_TYPE } from "../src/blocks/specs.ts";

describe("the order the hats are laid out in", () => {
  it("has one place for every hat of the language, so none is left where another is drawn over it", () => {
    const hats = [...SPECS_BY_TYPE]
      .filter(([, { spec }]) => spec.shape.as === "hat")
      .map(([type]) => type);
    expect(hats).not.toEqual([]);
    expect(HAT_ORDER.flat().toSorted()).toEqual([...hats, OUTPUTS_TYPE].toSorted());
  });
});
