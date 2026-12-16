import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { E2E, e2eSources } from "./support/playwright-modifiers.ts";

/** The module whose `test` carries the stall diagnostics, and whose `observe` gives a page a check makes for itself the same. */
const DIAGNOSTICS_MODULE = "stall-diagnostics.ts";
const PLAYWRIGHT = "@playwright/test";
/** Members of a Playwright object that make a page of the check's own, which no fixture instruments. */
const PAGE_MAKERS = new Set(["newPage", "newContext", "launch"]);

/** What a browser check's source imports and calls, as far as the diagnostics are concerned. */
interface Usage {
  readonly file: string;
  /** Whether `test` is taken from Playwright itself, so its pages carry no diagnostics. */
  readonly importsPlaywrightTest: boolean;
  /** Whether it makes pages of its own. */
  readonly makesPages: boolean;
  /** Whether it imports `observe` from the diagnostics module. */
  readonly importsObserve: boolean;
}

/**
 * Reads how a source uses Playwright's `test` and the pages it makes.
 * @param file - The file's path.
 * @param text - Its text.
 * @returns The usage.
 */
function usageOf(file: string, text: string): Usage {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let importsPlaywrightTest = false;
  let importsObserve = false;
  let makesPages = false;
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings;
      const typeOnlyImport = node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword;
      const names =
        bindings !== undefined && ts.isNamedImports(bindings) && !typeOnlyImport
          ? bindings.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text)
          : [];
      if (node.moduleSpecifier.text === PLAYWRIGHT && names.includes("test")) {
        importsPlaywrightTest = true;
      }
      if (basename(node.moduleSpecifier.text) === DIAGNOSTICS_MODULE && names.includes("observe")) {
        importsObserve = true;
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      PAGE_MAKERS.has(node.expression.name.text)
    ) {
      makesPages = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return { file, importsPlaywrightTest, importsObserve, makesPages };
}

/** Every browser check and its helpers, apart from the diagnostics module and the checks of it. */
function usages(): readonly Usage[] {
  return e2eSources()
    .filter((source) => basename(source.path) !== DIAGNOSTICS_MODULE)
    .map((source) => usageOf(source.path.slice(E2E.length + 1), readFileSync(source.path, "utf8")));
}

describe("the browser checks' stall diagnostics", () => {
  it("take Playwright's `test` from the diagnostics module, so a stall in any check attaches what was stuck", () => {
    expect(
      usages()
        .filter((usage) => usage.importsPlaywrightTest)
        .map((usage) => usage.file),
    ).toEqual([]);
  });

  it("are given to every page a check makes for itself, which no fixture instruments", () => {
    expect(
      usages()
        .filter((usage) => usage.makesPages && !usage.importsObserve)
        .map((usage) => usage.file),
    ).toEqual([]);
  });

  it("recognise both forms in a fixture of each", () => {
    const taken = usageOf(
      join(E2E, "fixture.ts"),
      'import { expect, test } from "@playwright/test";\nawait browser.newPage();',
    );
    expect(taken).toMatchObject({
      importsPlaywrightTest: true,
      makesPages: true,
      importsObserve: false,
    });
    const given = usageOf(
      join(E2E, "fixture.ts"),
      'import { expect } from "@playwright/test";\nimport { observe, test } from "./support/stall-diagnostics.ts";\nawait browser.newPage();',
    );
    expect(given).toMatchObject({
      importsPlaywrightTest: false,
      makesPages: true,
      importsObserve: true,
    });
  });
});
