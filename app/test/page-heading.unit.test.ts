import { describe, expect, it } from "vitest";
import { PRESETS } from "../src/experiments/presets.ts";
import { awaitedHeading } from "../src/page-heading.ts";

describe("the heading of a page that is still opening", () => {
  it("is the title the open page has where the address names a model of the library", () => {
    expect(awaitedHeading({ id: "life", kind: "model" })).toBe("Game of Life");
    expect(awaitedHeading({ kind: "new-experiment", model: "life" })).toBe(
      "Experiment: Game of Life",
    );
    expect(awaitedHeading({ kind: "new-model" })).toBe("My model");
  });

  it("names the model of every worked example", () => {
    for (const { id } of PRESETS) {
      expect(awaitedHeading({ id, kind: "preset" }), id).toMatch(/^Experiment: ./u);
    }
  });

  it("is the kind of page where the library holds nothing by the address's id", () => {
    expect(awaitedHeading({ id: "no-such-model", kind: "model" })).toBe("Model");
    expect(awaitedHeading({ kind: "new-experiment", model: "no-such-model" })).toBe("Experiment");
    expect(awaitedHeading({ id: "no-such-example", kind: "preset" })).toBe("Experiment");
  });

  it("is the kind of page where only the address's state or the browser's store holds the model", () => {
    expect(awaitedHeading({ kind: "run", state: "1.abc" })).toBe("Model");
    expect(awaitedHeading({ kind: "experiment", state: "1.abc" })).toBe("Experiment");
  });
});
