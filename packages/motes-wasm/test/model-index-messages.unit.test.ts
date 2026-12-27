import { describe, expect, it } from "vitest";
import * as api from "@mearman/motes-wasm/model";

const SIDE = 4;
const CELLS = SIDE * SIDE;
const SEED = 1;
const SALT = 7;
const VALUE = 1;
const HALF = 0.5;
const NOBODY: readonly number[] = [];
const ALONE: readonly number[] = [VALUE];
const PAIR: readonly number[] = [VALUE, VALUE];

/** Every member that takes the index of something: what is asked for, by the call that asks, and what it says there is instead. */
const REFUSED: readonly (readonly [string, () => unknown, string])[] = [
  [
    "an item of an empty list",
    () => api.itemAt(NOBODY, 0),
    "itemAt: the list is empty, so there is no item 0",
  ],
  [
    "an item past a list of one",
    () => api.itemAt(ALONE, PAIR.length + 1),
    "itemAt: the list has 1 item, so there is no item 3 (use 0)",
  ],
  [
    "an item before a list",
    () => api.itemAt(PAIR, -1),
    "itemAt: the list has 2 items, so there is no item -1 (use 0 to 1)",
  ],
  [
    "an item between two",
    () => api.itemAt(PAIR, HALF),
    "itemAt: the list has 2 items, and 0.5 is not a whole number (use 0 to 1)",
  ],
  [
    "a part of the only item",
    () => api.itemAt(ALONE, HALF),
    "itemAt: the list has 1 item, and 0.5 is not a whole number (use 0)",
  ],
  [
    "a part of an item of an empty list",
    () => api.itemAt(NOBODY, HALF),
    "itemAt: the list is empty, and 0.5 is not a whole number",
  ],
  [
    "an item by no number",
    () => api.itemAt(PAIR, NaN),
    "itemAt: the list has 2 items, and NaN is not a whole number (use 0 to 1)",
  ],
  [
    "an item to replace in an empty list",
    () => api.withItemAt(NOBODY, 0, VALUE),
    "withItemAt: the list is empty, so there is no item 0",
  ],
  [
    "an item to replace past a list",
    () => api.withItemAt(PAIR, PAIR.length, VALUE),
    "withItemAt: the list has 2 items, so there is no item 2 (use 0 to 1)",
  ],
  [
    "a coordinate past a position",
    () => api.coordinate(PAIR, PAIR.length),
    "coordinate: the position has 2 coordinates, so there is no coordinate 2 (use 0 to 1)",
  ],
  [
    "a cell past the space",
    () => api.centreOf(CELLS),
    "the space has 16 cells, so there is no cell 16 (use 0 to 15)",
  ],
];

/**
 * Runs a call in the setup of a world of 4 by 4 cells, since a member that reads the space needs a running callback.
 * @param call - The call.
 */
function runInSetup(call: () => unknown): void {
  const m = api.model("indexes");
  m.torus([SIDE, SIDE], "moore");
  m.patches("cell", { heat: api.f64(0) });
  m.setup(SALT, () => {
    call();
  });
  m.build(SEED)[Symbol.dispose]();
}

describe("the refusal of an index", () => {
  it.each(REFUSED)("says how many there are for %s", (_asked, call, message) => {
    expect(() => {
      runInSetup(() => {
        expect(call).toThrow(new RangeError(message));
      });
    }).not.toThrow();
  });

  it("says the same of a list of motes", () => {
    const m = api.model("indexes");
    m.torus([SIDE, SIDE], "moore");
    const cell = m.patches("cell", { heat: api.f64(0) });
    m.setup(SALT, () => {
      expect(() => api.itemAt(api.emptyMotes(cell), 0)).toThrow(
        new RangeError("itemAt: the list is empty, so there is no item 0"),
      );
      expect(() => api.itemAt(cell.all(), CELLS)).toThrow(
        new RangeError("itemAt: the list has 16 items, so there is no item 16 (use 0 to 15)"),
      );
    });
    m.build(SEED)[Symbol.dispose]();
    expect.assertions(2);
  });
});
