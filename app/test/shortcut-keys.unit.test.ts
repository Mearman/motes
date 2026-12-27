import { describe, expect, it } from "vitest";
import { HOTKEYS, NAVIGATION_KEYS, VIEWER_KEYS } from "../src/workbench/commands.tsx";
import { hotkeyParts } from "../src/workbench/shortcut-keys.tsx";

/** A key as printed: one character in capitals, or a name with a capital and small letters. */
const KEY_FORMAT = /^(?:[A-Z0-9?]|[A-Z][a-z]+)$/u;

const NOTATIONS = [
  ...Object.values(HOTKEYS),
  ...VIEWER_KEYS.map((key) => key.keys),
  ...NAVIGATION_KEYS.map((key) => key.keys),
];

describe("the printed keys of every shortcut", () => {
  it.each(NOTATIONS)("%s is printed in one style", (notation) => {
    for (const part of hotkeyParts(notation)) {
      expect(part).toMatch(KEY_FORMAT);
    }
  });
});

describe("the shortcuts of a model's page", () => {
  it("name the keys that move over the world and the one that picks there, which nothing else on the page lists", () => {
    const labels = new Map(VIEWER_KEYS.map(({ keys, label }) => [keys, label]));
    expect(labels.get("ArrowRight")).toMatch(/next cell of a slice/u);
    expect(labels.get("shift+ArrowRight")).toMatch(/crosshair/u);
    expect(labels.get("Enter")).toMatch(/ring segment/u);
  });
});
