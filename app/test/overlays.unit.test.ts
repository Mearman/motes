import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OVERLAYS_ID } from "../src/theme/theme.ts";

describe("what is drawn over the page", () => {
  it("has its place in index.html, a named landmark, without which every popup would be drawn nowhere", () => {
    const html = readFileSync(join(import.meta.dirname, "..", "index.html"), "utf8");
    expect(html).toMatch(
      new RegExp(`<div id="${OVERLAYS_ID}" role="region" aria-label="[^"]+">`, "u"),
    );
  });
});
