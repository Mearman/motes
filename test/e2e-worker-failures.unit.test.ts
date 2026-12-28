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
/** A worker started in code or in the page script a check writes as text. */
const STARTS_WORKER = /\bnew\s+(?:Shared)?Worker\s*\(/gu;
/** The module whose `Worker` is a thread of the check's own process and not of a page. */
const THREADS_MODULE = "node:worker_threads";

/** How a source that starts a worker deals with the worker failing. */
interface Usage {
  readonly file: string;
  /** Whether it starts a worker in a page. */
  readonly startsWorker: boolean;
  /** Whether it starts a thread of the check's own process. */
  readonly startsThread: boolean;
  /** Whether it listens for a thread's error, which no page reports. */
  readonly hearsError: boolean;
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
  let importsThread = false;
  let threads = 0;
  let hearsError = false;
  let importsWatch = false;
  let callsWatch = false;
  let waitsDuring = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === THREADS_MODULE
    ) {
      const bindings = node.importClause?.namedBindings;
      importsThread ||=
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some((element) => element.name.text === "Worker");
    }
    if (
      importsThread &&
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Worker"
    ) {
      threads += 1;
    }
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
      const [event] = node.arguments;
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "on" &&
        event !== undefined &&
        ts.isStringLiteral(event) &&
        event.text === "error"
      ) {
        hearsError = true;
      }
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

  return {
    callsWatch,
    file,
    hearsError,
    importsWatch,
    startsThread: threads > 0,
    startsWorker: [...text.matchAll(STARTS_WORKER)].length > threads,
    waitsDuring,
  };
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
            (usage.startsWorker &&
              !(usage.importsWatch && usage.callsWatch && usage.waitsDuring)) ||
            (usage.startsThread && !usage.hearsError),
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

  it("are told from a thread of the check's own process, which must be listened to for its error", () => {
    const thread = 'import { Worker } from "node:worker_threads";\nconst thread = new Worker(url);';
    expect(usageOf("e2e/fixture.ts", thread)).toMatchObject({
      hearsError: false,
      startsThread: true,
      startsWorker: false,
    });
    expect(usageOf("e2e/fixture.ts", `${thread}\nthread.on("error", end);`)).toMatchObject({
      hearsError: true,
      startsThread: true,
    });
    expect(
      usageOf("e2e/fixture.ts", `${thread}\nawait page.evaluate('new Worker("/entry.js")');`),
    ).toMatchObject({ startsThread: true, startsWorker: true });
  });
});
