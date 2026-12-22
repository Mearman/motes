import { readFileSync, readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
/** The directories of the checks that run in a browser and the entries they load there: the browser checks, the WebAssembly package's browser entries and the app's tests. */
const BROWSER_TEST_DIRECTORIES = [
  "e2e",
  join("packages", "motes-wasm", "test"),
  join("app", "test"),
];
/** The module that makes a failed worker end the wait for it. */
const FAILURES_MODULE = "worker-failures.ts";
/** A worker started in a page, in code or in the page script a check writes as text. */
const STARTS_WORKER = /\bnew\s+(?:Shared)?Worker\s*\(/u;

/** How a source that starts a worker in a page deals with the worker failing. */
interface Usage {
  readonly file: string;
  readonly startsWorker: boolean;
  /** Whether it imports `watchWorkers` from the failures module. */
  readonly importsWatch: boolean;
  /** Whether it calls `watchWorkers`. */
  readonly callsWatch: boolean;
  /** Whether it waits through a wire's `during`, which is what ends the wait at a failure. */
  readonly waitsDuring: boolean;
}

/**
 * Reads how a source starts workers and whether it watches them.
 * @param file - The file's path, relative to the repository.
 * @param text - Its text.
 * @returns The usage.
 */
function usageOf(file: string, text: string): Usage {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let importsWatch = false;
  let callsWatch = false;
  let waitsDuring = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      basename(node.moduleSpecifier.text) === FAILURES_MODULE
    ) {
      const bindings = node.importClause?.namedBindings;
      if (
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some((element) => element.name.text === "watchWorkers")
      ) {
        importsWatch = true;
      }
    }
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "watchWorkers") {
        callsWatch = true;
      }
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "during"
      ) {
        waitsDuring = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return { callsWatch, file, importsWatch, startsWorker: STARTS_WORKER.test(text), waitsDuring };
}

/**
 * Every TypeScript source of the browser checks and their entries, apart from the failures module, which is where the watching is done.
 * @returns Their usages.
 */
function usages(): readonly Usage[] {
  return BROWSER_TEST_DIRECTORIES.flatMap((directory) =>
    readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
      .filter(
        (entry) => entry.isFile() && /\.tsx?$/u.test(entry.name) && entry.name !== FAILURES_MODULE,
      )
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);

        return usageOf(relative(ROOT, path), readFileSync(path, "utf8"));
      }),
  );
}

describe("the workers the browser checks start", () => {
  it("are watched, so a worker that fails to load, throws or dies with its page fails the check at once with its own error rather than leaving a wait to run out", () => {
    expect(
      usages()
        .filter(
          (usage) =>
            usage.startsWorker && !(usage.importsWatch && usage.callsWatch && usage.waitsDuring),
        )
        .map((usage) => usage.file),
    ).toEqual([]);
  });

  it("are found in code and in page script, and their watching is recognised", () => {
    const inScript = usageOf(
      "e2e/fixture.ts",
      'await page.evaluate(\'new Worker("/entry.js", { type: "module" })\');',
    );
    expect(inScript).toMatchObject({
      startsWorker: true,
      waitsDuring: false,
      importsWatch: false,
      callsWatch: false,
    });
    const inCode = usageOf("app/test/fixture.ts", "const worker = new SharedWorker(url);");
    expect(inCode).toMatchObject({ startsWorker: true, importsWatch: false, callsWatch: false });
    const watched = usageOf(
      "e2e/fixture.ts",
      'import { watchWorkers } from "./support/worker-failures.ts";\nconst wire = await watchWorkers(page);\nawait wire.during(page.evaluate(\'new Worker("/entry.js")\'));',
    );
    expect(watched).toMatchObject({
      startsWorker: true,
      waitsDuring: true,
      importsWatch: true,
      callsWatch: true,
    });
    expect(usageOf("e2e/fixture.ts", "const workers = page.workers();").startsWorker).toBe(false);
  });
});
