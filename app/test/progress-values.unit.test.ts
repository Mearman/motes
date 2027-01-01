import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { percentDone } from "../src/percent-done.ts";

const SOURCES = join(import.meta.dirname, "..", "src");
/** A progress bar's opening tag, up to the end of its value. */
const BAR = /<Progress(?:\.Section)?\s[^<>]*?value=\{(?<value>[^}]*)\}/gu;

/** All of a thing, in percent. */
const WHOLE = 100;
/** A total whose third is not a whole percentage. */
const THIRDS = 3;
/** A percentage that a float of its ratio falls just short of. */
const PART = 29;
/** A run so long that all but its last step rounds to all of it. */
const LONG_RUN = 2_000_000_000;

describe("a progress bar's value", () => {
  it("is a whole percentage that says 100 only when all is done", () => {
    expect(percentDone(0, LONG_RUN)).toBe(0);
    expect(percentDone(1, THIRDS)).toBe(Math.floor(WHOLE / THIRDS));
    expect(percentDone(PART, WHOLE)).toBe(PART);
    expect(percentDone(LONG_RUN - 1, LONG_RUN)).toBe(WHOLE - 1);
    expect(percentDone(LONG_RUN, LONG_RUN)).toBe(WHOLE);
  });

  it("is made by percentDone wherever a bar is drawn", () => {
    const values = readdirSync(SOURCES, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
      .flatMap((entry) => {
        const path = join(entry.parentPath, entry.name);

        return [...readFileSync(path, "utf8").matchAll(BAR)].map(
          ([, value]) => `${relative(SOURCES, path)}: ${String(value)}`,
        );
      });
    expect(values.length).toBeGreaterThan(0);
    expect(values.filter((value) => !value.includes(": percentDone("))).toEqual([]);
  });
});
