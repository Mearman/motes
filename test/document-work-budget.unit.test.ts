import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_LOOP_PRODUCT } from "../src/document/index.ts";

/**
 * The constants of the model API's member table.
 * @returns The table's constants by name.
 */
function constants(): Readonly<Record<string, unknown>> {
  const table: unknown = JSON.parse(
    readFileSync(join(import.meta.dirname, "fixtures", "model-api-members.json"), "utf8"),
  );
  if (typeof table !== "object" || table === null || !("constants" in table)) {
    throw new TypeError("the table has no constants");
  }
  const { constants: found } = table;
  if (typeof found !== "object" || found === null) {
    throw new TypeError("the table's constants are not an object");
  }

  return Object.fromEntries(Object.entries(found));
}

describe("the document's loop ceiling and the runtime's work budget", () => {
  it("are one number: a tick may do as much as one loop nest the validator accepts", () => {
    expect(constants()["module.TICK_WORK_BUDGET"]).toBe(MAX_LOOP_PRODUCT);
  });
});
