import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { POPUPS, TOOLTIP_STATES, TOOLTIPS } from "../../e2e/support/floating-sites.ts";

const SOURCE = join(import.meta.dirname, "..", "src");
/** The start of a use of each component, or call, of Mantine's that opens something over the page, other than its tooltip. */
const OPENS_POPUP =
  /<(?:Autocomplete|Combobox|Dialog|Drawer|HoverCard|Menu|Modal|MultiSelect|Popover|Select|Spotlight|TagsInput)(?=\s)|\bopen(?:Confirm|Context)?Modal\(|\bnotifications\.show\(/gu;

/**
 * Counts the uses in the app's source that a pattern matches.
 * @param pattern - The pattern.
 * @returns How often each use is found, by its file and its text.
 */
function usesOf(pattern: Readonly<RegExp>): Readonly<Record<string, number>> {
  const counts = new Map<string, number>();
  for (const file of readdirSync(SOURCE, { encoding: "utf8", recursive: true })) {
    if (!/\.tsx?$/u.test(file)) {
      continue;
    }
    for (const [use] of readFileSync(join(SOURCE, file), "utf8").matchAll(pattern)) {
      const key = `${file}: ${use}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return Object.fromEntries(counts);
}

/**
 * Counts the entries of a table by the use each names.
 * @param uses - The use of each entry.
 * @returns How often each is named.
 */
function countOf(uses: readonly string[]): Readonly<Record<string, number>> {
  const counts = new Map<string, number>();
  for (const use of uses) {
    counts.set(use, (counts.get(use) ?? 0) + 1);
  }

  return Object.fromEntries(counts);
}

describe("the tables of what the app draws over the page", () => {
  it("name every tooltip of the source, so none goes unmeasured", () => {
    const uses = usesOf(/<Tooltip(?=\s)/gu);
    expect(uses).not.toEqual({});
    expect(countOf(Object.values(TOOLTIPS).map(({ file }) => `${file}: <Tooltip`))).toEqual(uses);
  });

  it("read every tooltip in some state of the app", () => {
    const read = new Set<string>(Object.values(TOOLTIP_STATES).flat());
    expect(Object.keys(TOOLTIPS).filter((name) => !read.has(name))).toEqual([]);
  });

  it("name every popup of the source, so none goes unmeasured", () => {
    const uses = usesOf(OPENS_POPUP);
    expect(uses).not.toEqual({});
    const named = Object.values(POPUPS).flatMap((popup) =>
      "site" in popup ? [`${popup.site.file}: ${popup.site.opens}`] : [],
    );
    expect(countOf(named)).toEqual(uses);
  });
});
