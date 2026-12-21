import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { MS_PER_TICK } from "./support/model-costs.ts";
import { budgetFor, BUDGET_FLOOR_MS, LOAD_MARGIN } from "./support/test-budget.ts";
import { auditTestFile } from "./support/test-budget-audit.ts";

const ROOT = join(import.meta.dirname, "..");
/** The directories of test files: the library's, the app's and the engine package's. */
const TEST_DIRECTORIES = ["test", join("app", "test"), join("packages", "motes-wasm", "test")];
/** The configurations that set a timeout for a whole project. */
const CONFIGURATIONS = ["vitest.config.ts", join("app", "vitest.config.ts")];

/**
 * Lists the test files under a directory.
 * @param directory - The directory, absolute.
 * @returns The files whose names end in `.test.ts`, at any depth.
 */
function testFilesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : testFilesUnder(path);
    }

    return entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

/**
 * Audits a source given as text, as a test file that imports the budget helper.
 * @param body - The code after the imports.
 * @returns The findings' reasons.
 */
function reasonsOf(body: string): readonly string[] {
  const imports = [
    `import { describe, it } from "vitest";`,
    `import { budgetFor } from "./support/test-budget.ts";`,
    `import { cases, drawn } from "./cases.ts";`,
    `import { listModels } from "@mearman/motes-wasm";`,
    `const COUNT = 60;`,
    `const FEW = [1, 2, 3];`,
  ].join("\n");

  return auditTestFile("probe.test.ts", `${imports}\n${body}`).map((found) => found.reason);
}

describe("the budget helper", () => {
  it("scales the idle cost of the work by the load margin", () => {
    const units = 400;
    const msPerUnit = 100;
    expect(budgetFor(units, msPerUnit)).toBe(units * msPerUnit * LOAD_MARGIN);
  });

  it("never gives less than a test has without one", () => {
    expect(budgetFor(0, 0)).toBe(BUDGET_FLOOR_MS);
    expect(budgetFor(1, 1)).toBe(BUDGET_FLOOR_MS);
  });

  it("refuses a count or a cost that is negative or not a number", () => {
    expect(() => budgetFor(-1, 1)).toThrow(RangeError);
    expect(() => budgetFor(1, Number.NaN)).toThrow(RangeError);
    expect(() => budgetFor(Number.POSITIVE_INFINITY, 1)).toThrow(RangeError);
  });
});

describe("the cost of a tick of each registered model", () => {
  it("is recorded for every registered model and for no other", () => {
    expect(Object.keys(MS_PER_TICK).toSorted()).toEqual(
      listModels()
        .map((model) => model.id)
        .toSorted(),
    );
  });

  it("is a positive number of milliseconds", () => {
    expect(
      Object.values(MS_PER_TICK).filter((cost) => !(Number.isFinite(cost) && cost > 0)),
    ).toEqual([]);
  });
});

describe("the audit of a test file's budgets", () => {
  it("finds a loop to a named count in a test with no derived budget", () => {
    expect(
      reasonsOf(
        `it("draws", () => { for (let seed = 1; seed <= COUNT; seed++) { drawn(seed); } });`,
      ),
    ).toHaveLength(1);
  });

  it("finds an array of a named count", () => {
    expect(
      reasonsOf(
        `it("makes", () => { Array.from({ length: COUNT }, (_, index) => drawn(index)); });`,
      ),
    ).toHaveLength(1);
  });

  it("finds a loop or an iteration over a registry, which grows as models are added", () => {
    expect(
      reasonsOf(`it("walks", () => { for (const model of listModels()) { drawn(model); } });`),
    ).toHaveLength(1);
    expect(
      reasonsOf(`it("maps", () => { listModels().map((model) => drawn(model)); });`),
    ).toHaveLength(1);
    expect(
      reasonsOf(
        `const IDS = listModels().map((model) => model.id); it("walks", () => { IDS.forEach((id) => drawn(id)); });`,
      ),
    ).toHaveLength(1);
  });

  it("finds a test registered for each case that a registry gives, and one registered in a loop over them", () => {
    expect(
      reasonsOf(`it.each(listModels())("runs %s", (entry) => { drawn(entry); });`),
    ).toHaveLength(1);
    expect(
      reasonsOf(
        `describe.each(listModels())("%s", (entry) => { it("runs", () => { drawn(entry); }); });`,
      ),
    ).toHaveLength(1);
    expect(
      reasonsOf(`for (const entry of listModels()) { it(entry.id, () => { drawn(entry); }); }`),
    ).toHaveLength(1);
  });

  it("finds a read of a number of ticks in a test that calls the project", () => {
    expect(reasonsOf(`const TICKS = 25; it("runs", () => { drawn(TICKS); });`)).toHaveLength(1);
    expect(reasonsOf(`it("runs", () => { drawn(cases.baselineTicks); });`)).toHaveLength(1);
  });

  it("finds a timeout that is a number, however it is spelled", () => {
    expect(reasonsOf(`it("runs", { timeout: 60_000 }, () => { drawn(1); });`)).toHaveLength(1);
    expect(
      reasonsOf(`const LIMIT_MS = 60_000; it("runs", { timeout: LIMIT_MS }, () => { drawn(1); });`),
    ).toHaveLength(1);
    expect(reasonsOf(`it("runs", () => { drawn(1); }, 60_000);`)).toHaveLength(1);
    expect(
      reasonsOf(
        `describe("group", { timeout: 60_000 }, () => { it("runs", () => { drawn(1); }); });`,
      ),
    ).toHaveLength(1);
  });

  it("finds a hook with a timeout that is a number, and a project timeout that is one", () => {
    expect(
      reasonsOf(`import { beforeAll } from "vitest"; beforeAll(() => { drawn(1); }, 60_000);`),
    ).toHaveLength(1);
    expect(reasonsOf(`export default { test: { testTimeout: 120_000 } };`)).toHaveLength(1);
  });

  it("finds a timeout made by a helper of the same name that is not the budget helper", () => {
    expect(
      auditTestFile(
        "probe.test.ts",
        `import { budgetFor } from "./elsewhere.ts"; it("runs", { timeout: budgetFor(1, 1) }, () => {});`,
      ),
    ).toHaveLength(1);
  });

  it("passes the same tests with a timeout the helper derived", () => {
    expect(
      reasonsOf(
        `it("draws", { timeout: budgetFor(COUNT, 10) }, () => { for (let seed = 1; seed <= COUNT; seed++) { drawn(seed); } });`,
      ),
    ).toEqual([]);
    expect(
      reasonsOf(
        `it.each(listModels())("runs %s", { timeout: budgetFor(listModels().length, 10) }, (entry) => { drawn(entry); });`,
      ),
    ).toEqual([]);
    expect(
      reasonsOf(
        `const BUDGET_MS = budgetFor(COUNT, 10); it("draws", { timeout: BUDGET_MS }, () => { for (let seed = 1; seed <= COUNT; seed++) { drawn(seed); } });`,
      ),
    ).toEqual([]);
    expect(
      reasonsOf(
        `describe("group", { timeout: budgetFor(COUNT, 10) }, () => { it("runs", () => { for (const entry of listModels()) { drawn(entry); } }); });`,
      ),
    ).toEqual([]);
  });

  it("passes a timeout that a function of the file derives with the helper", () => {
    expect(
      reasonsOf(
        `function budgetOf(count: number): number { return budgetFor(count, 10); } for (const model of listModels()) { it(model.id, { timeout: budgetOf(model.baselineTicks) }, () => { drawn(model); }); }`,
      ),
    ).toEqual([]);
  });

  it("finds a function that does not use the helper, whatever it is called", () => {
    expect(
      reasonsOf(
        `function budgetOf(count: number): number { return count * 10; } it("runs", { timeout: budgetOf(1) }, () => { drawn(1); });`,
      ),
    ).toHaveLength(1);
  });

  it("passes a test whose loops and cases are spelled out in the file, or that reshape values without calling the project", () => {
    expect(
      reasonsOf(`it("walks", () => { for (const entry of cases) { drawn(entry); } });`),
    ).toEqual([]);
    expect(reasonsOf(`it("maps", () => { listModels().map((model) => model.id); });`)).toEqual([]);
    expect(reasonsOf(`const TICKS = 25; it("sums", () => { Math.max(TICKS, 1); });`)).toEqual([]);
    expect(
      reasonsOf(`it("draws", () => { for (let seed = 1; seed <= 3; seed++) { drawn(seed); } });`),
    ).toEqual([]);
    expect(
      reasonsOf(
        `it("walks", () => { for (const entry of FEW) { drawn(entry); } FEW.map((entry) => entry + 1); });`,
      ),
    ).toEqual([]);
    expect(reasonsOf(`it.each(FEW)("runs %s", (entry) => { drawn(entry); });`)).toEqual([]);
    expect(
      reasonsOf(`it.each([["a", 1], ["b", 2]])("runs %s", (name, entry) => { drawn(entry); });`),
    ).toEqual([]);
    expect(
      reasonsOf(`it("draws", () => { Array.from({ length: 4 }, (_, index) => drawn(index)); });`),
    ).toEqual([]);
    expect(
      reasonsOf(`it("sorts", () => { Object.entries({ a: 1, b: 2 }).map(([key]) => key); });`),
    ).toEqual([]);
  });
});

describe("the budgets of this repository's tests", () => {
  const findings = TEST_DIRECTORIES.flatMap((directory) =>
    testFilesUnder(join(ROOT, directory)).flatMap((file) =>
      auditTestFile(relative(ROOT, file), readFileSync(file, "utf8")),
    ),
  );

  it("give every test whose work follows a count a timeout derived from that count, and every timeout is derived", () => {
    expect(
      findings.map((found) => `${found.file}:${String(found.line)} ${found.name}: ${found.reason}`),
    ).toEqual([]);
  });

  it("leave the project timeouts to the hang guard of the library and to vitest's own default for the app", () => {
    const declared = CONFIGURATIONS.flatMap((file) =>
      readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .flatMap((line, index) =>
          /testTimeout|hookTimeout/u.test(line)
            ? [`${file}:${String(index + 1)} ${line.trim()}`]
            : [],
        ),
    );
    expect(declared.filter((line) => !line.startsWith("vitest.config.ts"))).toEqual([]);
  });
});
