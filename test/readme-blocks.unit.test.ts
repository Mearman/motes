import { describe, expect, it } from "vitest";
import { readmeBlock } from "../scripts/readme-blocks.ts";

const PAGE = [
  "### One",
  "",
  "```sh",
  "# not a heading",
  "```",
  "",
  "```js",
  "first();",
  "```",
  "",
  "### Two",
  "",
  "```text",
  "second",
  "```",
  "",
].join("\n");

describe("a block of a page", () => {
  it("is the first of its language under its heading", () => {
    expect(readmeBlock(PAGE, "One", "js")).toBe("first();\n");
    expect(readmeBlock(PAGE, "Two", "text")).toBe("second\n");
  });

  it("is refused when the heading or the block is absent", () => {
    expect(() => readmeBlock(PAGE, "Three", "js")).toThrow("no section Three");
    expect(() => readmeBlock(PAGE, "One", "text")).toThrow("no text block under One");
  });
});
