import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import playwrightConfig from "../playwright.config.ts";
import {
  E2E,
  MODIFIERS,
  NON_MODIFIERS,
  e2eSources,
  modifierCalls,
  playwrightCallableMembers,
} from "./support/playwright-modifiers.ts";

/** The most a program over every browser check and Playwright's types may take to build: it type-checks them all. */
const ANALYSIS_HANG_GUARD_MS = 120_000;

/**
 * The lines of a fixture that end with a marker comment.
 * @param text - The fixture's text.
 * @param marker - The marker, without its comment slashes.
 * @returns The one-based line numbers.
 */
function markedLines(text: string, marker: string): number[] {
  return text
    .split("\n")
    .flatMap((line, index) => (line.endsWith(`// ${marker}`) ? [index + 1] : []));
}

describe("the browser checks", () => {
  it(
    "recognise every form in which a check skips, fails by design, slows or runs alone",
    () => {
      const text = readFileSync(
        join(import.meta.dirname, "fixtures", "e2e-skips", "forms.ts.txt"),
        "utf8",
      );
      const calls = modifierCalls([{ path: join(E2E, "fixture-forms.e2e.spec.ts"), text }]);
      expect(calls.map((call) => call.line)).toEqual(markedLines(text, "flagged"));
    },
    ANALYSIS_HANG_GUARD_MS,
  );

  it(
    "never skip themselves, fail by design, run slowly by request or run alone",
    () => {
      // A browser check that cannot run fails, so a broken launch or a missing feature is seen rather than passed over.
      const calls = modifierCalls(e2eSources()).map(
        (call) => `${call.path}:${String(call.line)}: ${call.member}`,
      );
      expect(calls).toEqual([]);
    },
    ANALYSIS_HANG_GUARD_MS,
  );

  it(
    "have every callable member of Playwright's test API classified, so a new way to skip is not missed",
    () => {
      const members = playwrightCallableMembers();
      const unclassified = [...members].filter(
        (name) => !MODIFIERS.has(name) && !NON_MODIFIERS.has(name),
      );
      expect(unclassified).toEqual([]);
      expect([...MODIFIERS].filter((name) => !members.has(name))).toEqual([]);
      expect([...NON_MODIFIERS].filter((name) => !members.has(name))).toEqual([]);
    },
    ANALYSIS_HANG_GUARD_MS,
  );

  it("are configured to refuse a focused check", () => {
    expect(playwrightConfig.forbidOnly).toBe(true);
  });

  it("write only storage keys the app reads", () => {
    const APP = join(import.meta.dirname, "..", "app", "src");
    const read = (directory: string): string[] =>
      readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
        .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
    const app = read(APP).join("\n");
    const written = read(E2E).flatMap((text) => [...text.matchAll(/"(motes-layout[\w-]*)"/gu)]);
    // A key a check writes that the app no longer reads leaves the check on the app's defaults without failing, as a renamed layout key once did.
    const stale = written.map((match) => match[1] ?? "").filter((key) => !app.includes(`"${key}"`));
    expect(stale).toEqual([]);
  });
});
