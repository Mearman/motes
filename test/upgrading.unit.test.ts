import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/** The one section of the upgrade notes that holds whatever release a reader comes from. */
const ALWAYS = "Opening a link another release made";
/** A section of changes, named by the release that brought them. */
const RELEASE = /^To \d+\.\d+$/u;

test("every section of the upgrade notes says which release its changes came with", () => {
  const notes = readFileSync(join(import.meta.dirname, "..", "docs", "upgrading.md"), "utf8");
  const sections = [...notes.matchAll(/^## (.+)$/gmu)].map(([, title]) => title);

  expect(sections.filter((title) => title !== ALWAYS && !RELEASE.test(String(title)))).toEqual([]);
});
