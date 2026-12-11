import { describe, expect, it } from "vitest";
import { basePathFrom } from "../base-path.ts";

describe("basePathFrom", () => {
  it.each([
    [undefined, "/"],
    ["", "/"],
    ["/", "/"],
    ["motes", "/motes/"],
    ["/motes", "/motes/"],
    ["/motes/", "/motes/"],
    ["//motes//v1//", "/motes/v1/"],
  ])("maps %j to %j", (input, expected) => {
    expect(basePathFrom({ BASE_PATH: input })).toBe(expected);
  });
});
