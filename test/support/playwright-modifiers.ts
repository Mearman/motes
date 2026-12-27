import { readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** The end of the path of Playwright's test types, wherever the package manager links them. */
const TEST_TYPES = "/playwright/types/test.d.ts";

const ROOT = join(import.meta.dirname, "..", "..");

/** The directory of the browser checks. */
export const E2E = join(ROOT, "e2e");

/** The members of Playwright's test API that make a check not run, run alone, run expecting failure or run with a longer limit. A call to one, through any receiver the types resolve to Playwright's own declarations, is a check that does not mean what it says. */
export const MODIFIERS: ReadonlySet<string> = new Set(["skip", "fixme", "fail", "slow", "only"]);

/** The other callable members of Playwright's test API, each of which leaves the check running and meaning what it says. A member of the installed types in neither set is new: it has to be classified here before the guard passes, so an upgrade cannot add a way to skip unseen. */
export const NON_MODIFIERS: ReadonlySet<string> = new Set([
  "abort",
  "afterAll",
  "afterEach",
  "attach",
  "beforeAll",
  "beforeEach",
  "configure",
  "describe",
  "extend",
  "info",
  "outputPath",
  "parallel",
  "serial",
  "setTimeout",
  "snapshotPath",
  "step",
  "use",
]);

/** What each browser check adds to the program that type-checks them all, with the loading of the types counted in, on an idle host in milliseconds, taken as the slowest of repeated runs there. */
export const MS_PER_SOURCE = 90;
/** What building the program over Playwright's types and one fixture costs on an idle host in milliseconds, taken as the slowest of repeated runs there: it loads the types, which every program pays once. */
export const MS_TO_LOAD_TYPES = 4000;

/** A source file to analyse: a path inside the repository and, for one that is not on disk, its text. */
export interface SourceFile {
  readonly path: string;
  readonly text?: string;
}

/** One call to a modifier of Playwright's test API. */
export interface ModifierCall {
  readonly path: string;
  readonly line: number;
  readonly member: string;
}

/**
 * The browser checks' source files.
 * @returns Every `.ts` file below the checks' directory.
 */
export function e2eSources(): readonly SourceFile[] {
  return readdirSync(E2E, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => ({ path: join(entry.parentPath, entry.name) }));
}

/**
 * The lines of a fixture that end with a marker comment.
 * @param text - The fixture's text.
 * @param marker - The marker, without its comment slashes.
 * @returns The one-based line numbers.
 */
export function markedLines(text: string, marker: string): number[] {
  return text
    .split("\n")
    .flatMap((line, index) => (line.endsWith(`// ${marker}`) ? [index + 1] : []));
}

/**
 * Builds a program over the given files with the repository's compiler options.
 * @param files - The files to analyse; one with text is served from memory, so a fixture needs no file of its own.
 * @returns The program.
 */
export function programOf(files: readonly SourceFile[]): ts.Program {
  const configPath = join(ROOT, "tsconfig.json");
  const read = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
  const options = ts.parseJsonConfigFileContent(read.config, ts.sys, ROOT).options;
  const overrides = new Map(
    files.flatMap((file) => (file.text === undefined ? [] : [[file.path, file.text] as const])),
  );
  const host = ts.createCompilerHost({ ...options, incremental: false });
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...rest) => {
    const text = overrides.get(name);

    return text === undefined
      ? getSourceFile(name, languageVersion, ...rest)
      : ts.createSourceFile(name, text, languageVersion, true);
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (name) => overrides.has(name) || fileExists(name);

  return ts.createProgram({
    rootNames: files.map((file) => file.path),
    options: { ...options, incremental: false },
    host,
  });
}

/**
 * Whether a declaration belongs to Playwright's test types.
 * @param declaration - Any declaration.
 * @returns Whether its file is the types of the `playwright` package.
 */
function isPlaywrightTypes(declaration: ts.Node): boolean {
  return declaration.getSourceFile().fileName.endsWith(TEST_TYPES);
}

/**
 * The text of a member's name.
 * @param name - A property name.
 * @returns The name when it is an identifier or a literal, and undefined for a computed name.
 */
function nameText(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)
    ? name.text
    : undefined;
}

/**
 * The name of the member a declaration belongs to.
 * @param declaration - A call signature, method or property in Playwright's types.
 * @returns The innermost named member containing it, or undefined for the test function's own signatures.
 */
function memberName(declaration: ts.Node): string | undefined {
  if (ts.isInterfaceDeclaration(declaration) || ts.isSourceFile(declaration)) {
    return undefined;
  }
  if (ts.isMethodSignature(declaration) || ts.isPropertySignature(declaration)) {
    return nameText(declaration.name);
  }

  return memberName(declaration.parent);
}

/**
 * Finds every call, in the given files, to a modifier of Playwright's test API.
 * @param files - The files to analyse.
 * @returns Each call with its file, one-based line and the member it names, in file order.
 */
export function modifierCalls(files: readonly SourceFile[]): readonly ModifierCall[] {
  const program = programOf(files);
  const checker = program.getTypeChecker();
  const found: ModifierCall[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const declaration = checker.getResolvedSignature(node)?.declaration;
      const member =
        declaration !== undefined && isPlaywrightTypes(declaration)
          ? memberName(declaration)
          : undefined;
      if (member !== undefined && MODIFIERS.has(member)) {
        const { line } = ts.getLineAndCharacterOfPosition(node.getSourceFile(), node.getStart());
        found.push({ path: node.getSourceFile().fileName, line: line + 1, member });
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) {
    const source = program.getSourceFile(file.path);
    if (source !== undefined) {
      visit(source);
    }
  }

  return found;
}

/**
 * Lists the callable members of Playwright's `TestType` and `TestInfo`, read from the installed types.
 * @returns Each member's name.
 * @throws Error when the installed types do not declare them where expected.
 */
export function playwrightCallableMembers(): ReadonlySet<string> {
  const entry = join(E2E, "address.e2e.spec.ts");
  const typesFile = programOf([{ path: entry }])
    .getSourceFiles()
    .find((file) => file.fileName.endsWith(TEST_TYPES));
  if (typesFile === undefined) {
    throw new Error(`Playwright's test types are not part of the program built from ${entry}`);
  }
  const names = new Set<string>();
  const members = (parent: ts.Node): void => {
    ts.forEachChild(parent, (child) => {
      if (!ts.isMethodSignature(child) && !ts.isPropertySignature(child)) {
        return;
      }
      const name = nameText(child.name);
      if (name === undefined) {
        return;
      }
      if (ts.isMethodSignature(child)) {
        names.add(name);
      } else if (child.type !== undefined && ts.isFunctionTypeNode(child.type)) {
        names.add(name);
      } else if (child.type !== undefined && ts.isTypeLiteralNode(child.type)) {
        if (child.type.members.some(ts.isCallSignatureDeclaration)) {
          names.add(name);
        }
        members(child.type);
      }
    });
  };
  for (const statement of typesFile.statements) {
    if (
      ts.isInterfaceDeclaration(statement) &&
      ["TestType", "TestInfo"].includes(statement.name.text)
    ) {
      members(statement);
    }
  }

  return names;
}
