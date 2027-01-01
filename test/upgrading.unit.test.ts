import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/** The one section of the upgrade notes that holds whatever release a reader comes from. */
const ALWAYS = "Opening a link another release made";
/** A section of changes, named by the release that brought them. */
const RELEASE = /^To (\d+\.\d+)$/u;
/** A note of a change that came with a patch release, which its heading names. */
const PATCH = /\((\d+\.\d+)\.[1-9]\d*\)$/u;
/** The changes known to have come with a patch release, by the start of their headings, and the release each came with. */
const IN_PATCH_RELEASES: readonly (readonly [string, string])[] = [
  ["Heaven's River steps its focus window and docks", "8.0.1"],
  ["A stopped search leaves its rows in `FILE.partial`", "8.0.1"],
];

const notes = readFileSync(join(import.meta.dirname, "..", "docs", "upgrading.md"), "utf8");

test("every section of the upgrade notes says which release its changes came with", () => {
  const sections = [...notes.matchAll(/^## (.+)$/gmu)].map(([, title]) => String(title));

  expect(sections.filter((title) => title !== ALWAYS && !RELEASE.test(title))).toEqual([]);
});

test("a note of a change that came with a patch release names it, under the section of its release", () => {
  let section = "";
  const headings: { readonly section: string; readonly title: string }[] = [];
  for (const [, marks, title] of notes.matchAll(/^(##+) (.+)$/gmu)) {
    if (marks === "##") {
      section = RELEASE.exec(String(title))?.[1] ?? "";
    } else {
      headings.push({ section, title: String(title) });
    }
  }
  for (const { section: within, title } of headings) {
    const named = PATCH.exec(title)?.[1];
    expect(named === undefined || named === within, title).toBe(true);
  }
  for (const [start, release] of IN_PATCH_RELEASES) {
    const heading = headings.find(({ title }) => title.startsWith(start));
    expect(heading?.title, start).toBe(`${start} (${release})`);
  }
});
