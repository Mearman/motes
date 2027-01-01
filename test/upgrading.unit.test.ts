import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/** The one section of the upgrade notes that holds whatever release a reader comes from. */
const ALWAYS = "Opening a link another release made";
/** A section of changes, named by the release that brought them. */
const RELEASE = /^To (\d+\.\d+)$/u;
/** The release a change came with, which its heading ends with. */
const CAME_WITH = /\((\d+\.\d+)\.\d+\)$/u;
/** The headings written before headings named their release, which keep what they say: a heading added since names its release. */
const BEFORE_HEADINGS_NAMED_RELEASES: ReadonlySet<string> = new Set([
  "The command line keeps a file that exists",
  "Models have new defaults",
  "Four models follow other rules",
  "Links",
  "The validator refuses more documents the engine could not run",
  "Python 3.9 is no longer supported",
  "Worlds built with the model API, coming from 5.12 or earlier",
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
      within !== "" && !BEFORE_HEADINGS_NAMED_RELEASES.has(title) && !CAME_WITH.test(title),
  );
  expect(unnamed.map(({ title }) => title)).toEqual([]);
  // A heading that is named there and is gone or has been given its release is a name left in the list.
  const titles = new Set(headings.map(({ title }) => title));
  expect([...BEFORE_HEADINGS_NAMED_RELEASES].filter((title) => !titles.has(title))).toEqual([]);
  for (const { section: within, title } of headings) {
    const named = CAME_WITH.exec(title)?.[1];
    expect(named === undefined || named === within, title).toBe(true);
  }
});
