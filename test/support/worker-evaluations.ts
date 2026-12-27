import ts from "typescript";
import { programOf } from "./playwright-modifiers.ts";
import type { SourceFile } from "./playwright-modifiers.ts";

/** The end of the path of the types that declare Playwright's `Worker`, wherever the package manager links them. */
const CORE_TYPES = "/playwright-core/types/types.d.ts";
/** The members of Playwright's `Worker` that run a script in the worker. */
const EVALUATIONS = ["evaluate", "evaluateHandle"] as const;

/** One place a check reaches for a way to run a script in a worker. */
export interface WorkerEvaluation {
  readonly path: string;
  readonly line: number;
}

/**
 * Whether a member is one of Playwright's `Worker` that runs a script in the worker. A member of a union or of a mapped type, such as `Page | Worker` or `Readonly<Worker>`, carries the declarations of the members it was made from.
 * @param member - A member, or undefined for none.
 * @returns Whether any of its declarations is one of those.
 */
function runsInWorker(member: ts.Symbol | undefined): boolean {
  return (member?.declarations ?? []).some(
    (declaration) =>
      ts.isInterfaceDeclaration(declaration.parent) &&
      declaration.parent.name.text === "Worker" &&
      declaration.getSourceFile().fileName.endsWith(CORE_TYPES) &&
      EVALUATIONS.some((name) => name === member?.name),
  );
}

/**
 * Finds every place in the given files that names a member of Playwright's `Worker` that runs a script in the worker, called or not, or that hands a worker on as a type of another name with such a member, through which a call would no longer show whose it is.
 * @param files - The files to analyse.
 * @returns Each place with its file and one-based line, in file order.
 */
export function workerEvaluations(files: readonly SourceFile[]): readonly WorkerEvaluation[] {
  const program = programOf(files);
  const checker = program.getTypeChecker();
  const names = (node: ts.Node): boolean => {
    if (ts.isPropertyAccessExpression(node)) {
      return runsInWorker(checker.getSymbolAtLocation(node.name));
    }
    if (ts.isElementAccessExpression(node)) {
      return runsInWorker(checker.getSymbolAtLocation(node.argumentExpression));
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;

      return (
        ts.isIdentifier(name) &&
        runsInWorker(checker.getTypeAtLocation(node.parent).getProperty(name.text))
      );
    }

    return false;
  };
  const disguises = (node: ts.Node): boolean => {
    // A pattern's type is made from the names it takes, which the pattern's own elements are read for.
    if (
      !ts.isExpression(node) ||
      (ts.isVariableDeclaration(node.parent) && ts.isObjectBindingPattern(node.parent.name))
    ) {
      return false;
    }
    const wanted = checker.getContextualType(node);
    if (wanted === undefined) {
      return false;
    }
    const given = checker.getNonNullableType(checker.getTypeAtLocation(node));
    const target = checker.getNonNullableType(wanted);

    return EVALUATIONS.some((name) => {
      const member = checker.getPropertyOfType(target, name);

      return (
        member !== undefined &&
        !runsInWorker(member) &&
        runsInWorker(checker.getPropertyOfType(given, name))
      );
    });
  };
  const found: WorkerEvaluation[] = [];
  const visit = (node: ts.Node): void => {
    if (names(node) || disguises(node)) {
      const source = node.getSourceFile();
      const { line } = ts.getLineAndCharacterOfPosition(source, node.getStart());
      found.push({ line: line + 1, path: source.fileName });
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) {
    const source = program.getSourceFile(file.path);
    if (source === undefined) {
      throw new Error(`${file.path} is not part of the program built from it`);
    }
    visit(source);
  }

  return found;
}
