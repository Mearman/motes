import { describe, expect, test } from "vitest";
import { DECLARED } from "./support/space-kind-models.ts";
import { storedManifest } from "./stored-goldens.ts";

const SEED = 7;

describe("the kinds of space the model API declares", () => {
  test("are every kind of space the engine's golden spaces hold", () => {
    const engineKinds = new Set(
      Object.values(storedManifest().spaces).map((entry) => {
        if (typeof entry !== "object" || entry === null || !("kind" in entry)) {
          throw new TypeError("a golden space has no kind");
        }
        const { kind } = entry;
        if (
          typeof kind !== "object" ||
          kind === null ||
          !("kind" in kind) ||
          typeof kind.kind !== "string"
        ) {
          throw new TypeError("a golden space's kind has no kind");
        }

        return kind.kind;
      }),
    );
    const byName = (a: string, b: string): number => a.localeCompare(b);
    expect([...engineKinds].toSorted(byName)).toStrictEqual(Object.keys(DECLARED).toSorted(byName));
  });

  for (const [kind, declared] of Object.entries(DECLARED)) {
    test(`include a space of kind ${kind}`, () => {
      const { m, tier } = declared();
      expect(m.build(SEED).tierSpace(tier).spaceKind.kind).toBe(kind);
    });
  }
});
