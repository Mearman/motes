import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import playwrightConfig from "../playwright.config.ts";
import {
  E2E,
  MODIFIERS,
  MS_PER_SOURCE,
  MS_TO_LOAD_TYPES,
  NON_MODIFIERS,
  e2eSources,
  markedLines,
  modifierCalls,
  playwrightCallableMembers,
} from "./support/playwright-modifiers.ts";
import { budgetFor } from "./support/test-budget.ts";

describe("the browser checks", () => {
  it(
    "recognise every form in which a check skips, fails by design, slows or runs alone",
    { timeout: budgetFor(1, MS_TO_LOAD_TYPES) },
    () => {
      const text = readFileSync(
        join(import.meta.dirname, "fixtures", "e2e-skips", "forms.ts.txt"),
        "utf8",
      );
      const calls = modifierCalls([{ path: join(E2E, "fixture-forms.e2e.spec.ts"), text }]);
      expect(calls.map((call) => call.line)).toEqual(markedLines(text, "flagged"));
    },
  );

  it(
    "never skip themselves, fail by design, run slowly by request or run alone",
    { timeout: budgetFor(e2eSources().length, MS_PER_SOURCE) },
    () => {
      // A browser check that cannot run fails, so a broken launch or a missing feature is seen rather than passed over.
      const calls = modifierCalls(e2eSources()).map(
        (call) => `${call.path}:${String(call.line)}: ${call.member}`,
      );
      expect(calls).toEqual([]);
    },
  );

  it(
    "have every callable member of Playwright's test API classified, so a new way to skip is not missed",
    { timeout: budgetFor(1, MS_TO_LOAD_TYPES) },
    () => {
      const members = playwrightCallableMembers();
      const unclassified = [...members].filter(
        (name) => !MODIFIERS.has(name) && !NON_MODIFIERS.has(name),
      );
      expect(unclassified).toEqual([]);
      expect([...MODIFIERS].filter((name) => !members.has(name))).toEqual([]);
      expect([...NON_MODIFIERS].filter((name) => !members.has(name))).toEqual([]);
    },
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
