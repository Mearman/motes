import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { readmeBlock } from "../scripts/readme-blocks.ts";

describe("the README's install of the optional peer", () => {
  it("asks for the range the package declares", () => {
    const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");

    expect(readmeBlock(readme, "TypeScript", "sh")).toBe(
      `npm install typescript@${manifest.peerDependencies.typescript}\n`,
    );
  });
});
