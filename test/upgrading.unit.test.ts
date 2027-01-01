import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/** The one section of the upgrade notes that holds whatever release a reader comes from. */
const ALWAYS = "Opening a link another release made";
/** A section of changes, named by the release that brought them. */
const RELEASE = /^To (\d+\.\d+)$/u;
/** The release a change came with, which its heading ends with. */
const CAME_WITH = /\((\d+\.\d+)\.\d+\)$/u;
/** The headings written before headings named their release, by the section they sit in and what they say: a heading added since names its release, and one copied into another section is not exempt. */
const BEFORE_HEADINGS_NAMED_RELEASES: ReadonlySet<string> = new Set([
  "7.0|The command line keeps a file that exists",
  "7.0|Models have new defaults",
  "7.0|Four models follow other rules",
  "7.0|Links",
  "6.2|The validator refuses more documents the engine could not run",
  "6.0|Python 3.9 is no longer supported",
  "6.0|Worlds built with the model API, coming from 5.12 or earlier",
]);

const notes = readFileSync(join(import.meta.dirname, "..", "docs", "upgrading.md"), "utf8");

test("every section of the upgrade notes says which release its changes came with", () => {
  const sections = [...notes.matchAll(/^## (.+)$/gmu)].map(([, title]) => String(title));

  expect(sections.filter((title) => title !== ALWAYS && !RELEASE.test(title))).toEqual([]);
});

test("every note of a change names its release, under the section of that release", () => {
  let section = "";
  const headings: { readonly section: string; readonly title: string }[] = [];
  for (const [, marks, title] of notes.matchAll(/^(##+) (.+)$/gmu)) {
    if (marks === "##") {
      section = RELEASE.exec(String(title))?.[1] ?? "";
    } else {
      headings.push({ section, title: String(title) });
    }
  }
  const unnamed = headings.filter(
    ({ section: within, title }) =>
      within !== "" &&
      !BEFORE_HEADINGS_NAMED_RELEASES.has(`${within}|${title}`) &&
      !CAME_WITH.test(title),
  );
  expect(unnamed.map(({ title }) => title)).toEqual([]);
  // A heading that is named there and is gone or has been given its release is a name left in the list.
  const keys = headings.map(({ section: within, title }) => `${within}|${title}`);
  // A heading twice in a section would be exempt twice for one entry.
  expect(keys.filter((key, at) => keys.indexOf(key) !== at)).toEqual([]);
  const titles = new Set(keys);
  expect([...BEFORE_HEADINGS_NAMED_RELEASES].filter((title) => !titles.has(title))).toEqual([]);
  for (const { section: within, title } of headings) {
    const named = CAME_WITH.exec(title)?.[1];
    expect(named === undefined || named === within, title).toBe(true);
  }
});
