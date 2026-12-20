import { basename } from "node:path";
import ts from "typescript";

/** The module that holds the helper a budget comes from. */
const BUDGET_MODULE = "test-budget.ts";
/** The helper's name. */
const BUDGET_HELPER = "budgetFor";
/** The calls that register a test. */
const TEST_FUNCTIONS: ReadonlySet<string> = new Set(["it", "test"]);
/** The calls that register a group of tests, whose own options reach the tests inside. */
const GROUP_FUNCTIONS: ReadonlySet<string> = new Set(["describe"]);
/** The calls that register a setup or teardown, whose second argument may be a timeout. */
const HOOK_FUNCTIONS: ReadonlySet<string> = new Set([
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
]);
/** The members of `it` and `test` that modify how a registration runs and leave its arguments as they were. */
const MODIFIERS: ReadonlySet<string> = new Set(["concurrent", "fails", "only", "sequential", "skip"]);
/** The array methods that run their callback once per element. */
const ITERATIONS: ReadonlySet<string> = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "some",
]);
/** The calls on a collection of literals that give a collection of literals, which add no count beyond the literals. */
const PURE_METHODS: ReadonlySet<string> = new Set([
  "concat",
  "entries",
  "filter",
  "flat",
  "flatMap",
  "join",
  "keys",
  "map",
  "slice",
  "sort",
  "split",
  "toReversed",
  "toSorted",
  "trim",
  "values",
]);
/** The built-in calls whose result holds only what its arguments hold. */
const PURE_FUNCTIONS: ReadonlySet<string> = new Set([
  "Array.from",
  "Object.entries",
  "Object.freeze",
  "Object.fromEntries",
  "Object.keys",
  "Object.values",
]);
/** The built-in constructors whose result holds only what its arguments hold. */
const PURE_CONSTRUCTORS: ReadonlySet<string> = new Set(["Map", "Set"]);
/** The comparison operators of a loop's condition. */
const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** A test the audit found without the budget its work needs, or with a timeout that is not derived. */
export interface Finding {
  /** The file's path as given. */
  readonly file: string;
  /** The line of the registration, from 1. */
  readonly line: number;
  /** The text of the test's name argument. */
  readonly name: string;
  /** Why the test is a finding. */
  readonly reason: string;
}

/** A call that registers a test or a group, seen through its modifiers and its `each`. */
interface Registration {
  readonly call: ts.CallExpression;
  /** The collection of cases an `each` spells, when there is one. */
  readonly cases: ts.Expression | undefined;
  readonly kind: "group" | "test";
}

/**
 * Reads the name a callee spells without its call parts, such as `Object.entries` or `it`.
 * @param callee - The expression called.
 * @returns The dotted name, or `undefined` when the callee is not a chain of names.
 */
function dottedName(callee: ts.Expression): string | undefined {
  if (ts.isIdentifier(callee)) {
    return callee.text;
  }
  if (ts.isPropertyAccessExpression(callee)) {
    const head = dottedName(callee.expression);

    return head === undefined ? undefined : `${head}.${callee.name.text}`;
  }

  return undefined;
}

/**
 * Reads a call as a registration of a test or a group: `it(...)`, `it.skip(...)`, `it.each(cases)(...)` and `describe.each(cases)(...)`.
 * @param call - A call expression.
 * @returns The registration, or `undefined` when the call registers neither.
 */
function registrationOf(call: ts.CallExpression): Registration | undefined {
  let callee = call.expression;
  let cases: ts.Expression | undefined;
  if (ts.isCallExpression(callee) && ts.isPropertyAccessExpression(callee.expression)) {
    if (callee.expression.name.text !== "each") {
      return undefined;
    }
    [cases] = callee.arguments;
    callee = callee.expression.expression;
  } else if (ts.isPropertyAccessExpression(callee) && callee.name.text === "each") {
    return undefined;
  }
  while (ts.isPropertyAccessExpression(callee) && MODIFIERS.has(callee.name.text)) {
    callee = callee.expression;
  }
  if (!ts.isIdentifier(callee)) {
    return undefined;
  }
  if (TEST_FUNCTIONS.has(callee.text)) {
    return { call, cases, kind: "test" };
  }
  if (GROUP_FUNCTIONS.has(callee.text)) {
    return { call, cases, kind: "group" };
  }

  return undefined;
}

/** What a file declares at its top level, which the audit follows an identifier into. */
interface Scope {
  /** Every `const` initialiser of a top-level name. */
  readonly constants: ReadonlyMap<string, readonly ts.Expression[]>;
  /** The names a file imports as values, whose contents the audit cannot see. */
  readonly imported: ReadonlySet<string>;
  /** The top-level names of functions and of bindings that are not constants, whose results the audit cannot see. */
  readonly opaque: ReadonlySet<string>;
  /** The local names that stand for the budget helper. */
  readonly budgetNames: ReadonlySet<string>;
}

/**
 * Reads what a source file imports and declares at its top level.
 * @param source - The parsed file.
 * @returns The scope.
 */
function scopeOf(source: ts.SourceFile): Scope {
  const constants = new Map<string, ts.Expression[]>();
  const imported = new Set<string>();
  const opaque = new Set<string>();
  const budgetNames = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (clause === undefined || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) {
        continue;
      }
      if (clause.name !== undefined) {
        imported.add(clause.name.text);
      }
      const bindings = clause.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        imported.add(bindings.name.text);
      }
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements.filter((found) => !found.isTypeOnly)) {
          imported.add(element.name.text);
          if (
            (element.propertyName ?? element.name).text === BUDGET_HELPER &&
            basename(statement.moduleSpecifier.text) === BUDGET_MODULE
          ) {
            budgetNames.add(element.name.text);
          }
        }
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      opaque.add(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      const isConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) {
          continue;
        }
        if (isConst && declaration.initializer !== undefined) {
          constants.set(declaration.name.text, [
            ...(constants.get(declaration.name.text) ?? []),
            declaration.initializer,
          ]);
        } else {
          opaque.add(declaration.name.text);
        }
      }
    }
  }

  return { budgetNames, constants, imported, opaque };
}

/**
 * Strips the wrappers that leave a value as it was: parentheses, `as` and `satisfies`, and a non-null assertion.
 * @param expression - An expression.
 * @returns The expression inside the wrappers.
 */
function unwrapped(expression: ts.Expression): ts.Expression {
  let inner = expression;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isNonNullExpression(inner)
  ) {
    inner = inner.expression;
  }

  return inner;
}

/**
 * Whether an expression holds only what the file spells out: literals, collections of them and pure calls on them.
 * A name counts by what it is declared as, and a name the audit cannot see into (an import) does not count as literals, since its size is not on the page.
 * @param expression - The expression.
 * @param scope - The file's scope.
 * @param followed - The names being followed, so a name that refers to itself ends the search.
 * @returns Whether the expression adds no generated count.
 */
function spelledOut(
  expression: ts.Expression,
  scope: Scope,
  followed: ReadonlySet<string> = new Set(),
): boolean {
  const inner = unwrapped(expression);
  const same = (next: ts.Expression): boolean => spelledOut(next, scope, followed);
  if (
    ts.isNumericLiteral(inner) ||
    ts.isStringLiteralLike(inner) ||
    ts.isRegularExpressionLiteral(inner) ||
    ts.isBigIntLiteral(inner) ||
    inner.kind === ts.SyntaxKind.TrueKeyword ||
    inner.kind === ts.SyntaxKind.FalseKeyword ||
    inner.kind === ts.SyntaxKind.NullKeyword ||
    ts.isArrowFunction(inner) ||
    ts.isFunctionExpression(inner)
  ) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(inner)) {
    return same(inner.operand);
  }
  if (ts.isTemplateExpression(inner)) {
    return inner.templateSpans.every((span) => same(span.expression));
  }
  if (ts.isArrayLiteralExpression(inner)) {
    return inner.elements.every((element) =>
      same(ts.isSpreadElement(element) ? element.expression : element),
    );
  }
  if (ts.isObjectLiteralExpression(inner)) {
    return inner.properties.every((property) => {
      if (ts.isPropertyAssignment(property)) {
        return same(property.initializer);
      }
      if (ts.isShorthandPropertyAssignment(property)) {
        return same(property.name);
      }
      return ts.isSpreadAssignment(property) && same(property.expression);
    });
  }
  if (ts.isIdentifier(inner)) {
    if (followed.has(inner.text)) {
      return true;
    }
    if (scope.imported.has(inner.text) || scope.opaque.has(inner.text)) {
      return false;
    }
    const declared = scope.constants.get(inner.text);
    const next = new Set(followed).add(inner.text);

    return declared === undefined || declared.every((found) => spelledOut(found, scope, next));
  }
  if (ts.isPropertyAccessExpression(inner)) {
    return same(inner.expression);
  }
  if (ts.isElementAccessExpression(inner)) {
    return same(inner.expression);
  }
  if (ts.isBinaryExpression(inner)) {
    return same(inner.left) && same(inner.right);
  }
  if (ts.isConditionalExpression(inner)) {
    return same(inner.whenTrue) && same(inner.whenFalse);
  }
  if (ts.isNewExpression(inner)) {
    const name = dottedName(inner.expression);

    return (
      name !== undefined &&
      PURE_CONSTRUCTORS.has(name) &&
      (inner.arguments ?? []).every((argument) => same(argument))
    );
  }
  if (ts.isCallExpression(inner)) {
    const name = dottedName(inner.expression);
    if (name !== undefined && PURE_FUNCTIONS.has(name)) {
      return inner.arguments.every((argument) => same(argument));
    }
    if (ts.isPropertyAccessExpression(inner.expression) && PURE_METHODS.has(inner.expression.name.text)) {
      return same(inner.expression.expression) && inner.arguments.every((argument) => same(argument));
    }
    // A call of something the file or an import defines gives a collection of a size the page does not show; a call on a local value is the test's own business.
    return !(ts.isIdentifier(root(inner.expression)) && !same(root(inner.expression)));
  }

  return false;
}

/**
 * Finds the identifier a chain of members and calls starts from.
 * @param expression - The chain.
 * @returns Its first expression.
 */
function root(expression: ts.Expression): ts.Expression {
  let first = unwrapped(expression);
  while (
    ts.isPropertyAccessExpression(first) ||
    ts.isElementAccessExpression(first) ||
    ts.isCallExpression(first)
  ) {
    first = unwrapped(first.expression);
  }

  return first;
}

/**
 * Whether a loop's bound is a count the file keeps apart from the loop: anything but a literal number or the length of a collection spelled out.
 * @param bound - The expression that ends the loop or sizes the array.
 * @param scope - The file's scope.
 * @returns Whether the bound is generated.
 */
function generatedBound(bound: ts.Expression, scope: Scope): boolean {
  const inner = unwrapped(bound);
  if (ts.isNumericLiteral(inner)) {
    return false;
  }
  if (ts.isPropertyAccessExpression(inner) && inner.name.text === "length") {
    return !spelledOut(inner.expression, scope);
  }

  return true;
}

/**
 * Whether a `for` statement's condition compares the loop's counter with a generated bound.
 * @param loop - The statement.
 * @param scope - The file's scope.
 * @returns Whether the loop runs a generated number of times.
 */
function countsToGenerated(loop: ts.ForStatement, scope: Scope): boolean {
  const { condition, initializer } = loop;
  if (condition === undefined) {
    return true;
  }
  if (!ts.isBinaryExpression(condition) || !COMPARISONS.has(condition.operatorToken.kind)) {
    return true;
  }
  const counters = new Set<string>();
  if (initializer !== undefined && ts.isVariableDeclarationList(initializer)) {
    for (const declaration of initializer.declarations) {
      if (ts.isIdentifier(declaration.name)) {
        counters.add(declaration.name.text);
      }
    }
  }
  return [condition.left, condition.right]
    .filter((side) => !(ts.isIdentifier(side) && counters.has(side.text)))
    .some((side) => generatedBound(side, scope));
}

/**
 * Reads the name of the identifier or member an expression ends in.
 * @param expression - An expression.
 * @returns Its last name, or `undefined` when it ends in neither.
 */
function lastName(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) {
    return expression.text;
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return expression.name.text;
  }

  return undefined;
}

/** A count of ticks by its name: `ticks`, `TICKS`, `baselineTicks`, `WARM_UP_TICKS`, `PROBED_TICKS`. */
const TICKS_NAME = /(?:^|[_a-z])ticks$/iu;

/**
 * Finds why the work inside a node is a generated count, if it is.
 * The nested registrations are left out, since each is judged on its own.
 * @param body - The node to search.
 * @param scope - The file's scope.
 * @returns The reason, or `undefined` when no count scales the work.
 */
function generatedWork(body: ts.Node, scope: Scope): string | undefined {
  let reason: string | undefined;
  const visit = (node: ts.Node): void => {
    if (reason !== undefined) {
      return;
    }
    if (ts.isCallExpression(node) && registrationOf(node) !== undefined) {
      return;
    }
    if (ts.isForStatement(node) && countsToGenerated(node, scope)) {
      reason = `a loop to ${node.condition?.getText() ?? "no end"}`;
    } else if (
      (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !spelledOut(node.expression, scope)
    ) {
      reason = `a loop over ${node.expression.getText()}`;
    } else if (ts.isWhileStatement(node) || ts.isDoStatement(node)) {
      reason = "a loop with no counted end";
    } else if (ts.isCallExpression(node)) {
      const { expression } = node;
      if (
        ts.isPropertyAccessExpression(expression) &&
        ITERATIONS.has(expression.name.text) &&
        !spelledOut(expression.expression, scope)
      ) {
        reason = `${expression.name.text} over ${expression.expression.getText()}`;
      } else if (dottedName(expression) === "Array.from") {
        const [first] = node.arguments;
        const literal = first === undefined ? undefined : unwrapped(first);
        const length =
          literal !== undefined && ts.isObjectLiteralExpression(literal)
            ? lengthOf(literal)
            : undefined;
        if (length !== undefined && generatedBound(length, scope)) {
          reason = `an array of ${length.getText()}`;
        } else if (first !== undefined && !spelledOut(first, scope)) {
          reason = `an array from ${first.getText()}`;
        }
      }
    } else if (
      (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) &&
      TICKS_NAME.test(lastName(node) ?? "")
    ) {
      reason = `ticks read from ${node.getText()}`;
    }
    if (reason === undefined) {
      ts.forEachChild(node, visit);
    }
  };
  visit(body);

  return reason;
}

/**
 * Reads the `length` member of an object literal.
 * @param literal - The literal, such as `{ length: COUNT }`.
 * @returns The expression of the length, or `undefined` when there is none.
 */
function lengthOf(literal: ts.ObjectLiteralExpression): ts.Expression | undefined {
  for (const property of literal.properties) {
    if (ts.isPropertyAssignment(property) && property.name.getText() === "length") {
      return property.initializer;
    }
    if (ts.isShorthandPropertyAssignment(property) && property.name.text === "length") {
      return property.name;
    }
  }

  return undefined;
}

/**
 * Whether an expression is a call of the budget helper, or a constant declared as one.
 * @param expression - The expression.
 * @param scope - The file's scope.
 * @returns Whether it is derived by the helper.
 */
function isBudget(expression: ts.Expression, scope: Scope): boolean {
  const inner = unwrapped(expression);
  if (ts.isCallExpression(inner)) {
    return ts.isIdentifier(inner.expression) && scope.budgetNames.has(inner.expression.text);
  }
  if (ts.isIdentifier(inner)) {
    const declared = scope.constants.get(inner.text);

    return (
      declared !== undefined &&
      declared.length > 0 &&
      declared.every((found) => isBudget(found, scope))
    );
  }

  return false;
}

/**
 * Reads the timeout options of a registration or hook: a `timeout` member of an options object, or a trailing number.
 * @param call - The call.
 * @returns The expressions given as timeouts.
 */
function timeoutsOf(call: ts.CallExpression): readonly ts.Expression[] {
  const timeouts: ts.Expression[] = [];
  for (const argument of call.arguments) {
    const inner = unwrapped(argument);
    if (ts.isObjectLiteralExpression(inner)) {
      for (const property of inner.properties) {
        if (ts.isPropertyAssignment(property) && property.name.getText() === "timeout") {
          timeouts.push(property.initializer);
        }
        if (ts.isShorthandPropertyAssignment(property) && property.name.text === "timeout") {
          timeouts.push(property.name);
        }
      }
    }
  }
  const callback = call.arguments.findIndex(
    (argument) => ts.isArrowFunction(unwrapped(argument)) || ts.isFunctionExpression(unwrapped(argument)),
  );
  const trailing = callback < 0 ? undefined : call.arguments[callback + 1];
  if (trailing !== undefined) {
    timeouts.push(trailing);
  }

  return timeouts;
}

/**
 * Collects the cases of every enclosing `each`, loop and iteration whose body registers the node: the counts the test is one of.
 * @param node - A registration.
 * @param scope - The file's scope.
 * @returns The reasons the test is generated by its surroundings.
 */
function generatingAncestors(node: ts.Node, scope: Scope): readonly string[] {
  const reasons: string[] = [];
  for (let parent: ts.Node | undefined = node.parent; parent !== undefined; parent = parent.parent) {
    if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
      if (!spelledOut(parent.expression, scope)) {
        reasons.push(`registered in a loop over ${parent.expression.getText()}`);
      }
    } else if (ts.isForStatement(parent) && countsToGenerated(parent, scope)) {
      reasons.push(`registered in a loop to ${parent.condition?.getText() ?? "no end"}`);
    } else if (ts.isCallExpression(parent)) {
      const registration = registrationOf(parent);
      if (registration?.kind === "group" && registration.cases !== undefined) {
        if (!spelledOut(registration.cases, scope)) {
          reasons.push(`in a group of cases from ${registration.cases.getText()}`);
        }
      } else if (
        ts.isPropertyAccessExpression(parent.expression) &&
        ITERATIONS.has(parent.expression.name.text) &&
        !spelledOut(parent.expression.expression, scope)
      ) {
        reasons.push(`registered in ${parent.expression.name.text} over ${parent.expression.expression.getText()}`);
      }
    }
  }

  return reasons;
}

/**
 * Whether a registration, or a group it sits in, carries a derived budget.
 * @param node - The registration.
 * @param scope - The file's scope.
 * @returns Whether a timeout from the helper reaches the test.
 */
function budgeted(node: ts.CallExpression, scope: Scope): boolean {
  for (let parent: ts.Node | undefined = node; parent !== undefined; parent = parent.parent) {
    if (
      ts.isCallExpression(parent) &&
      registrationOf(parent) !== undefined &&
      timeoutsOf(parent).some((timeout) => isBudget(timeout, scope))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Audits one test file for the budgets its tests need.
 * A timeout that the budget helper did not derive is a finding wherever it stands. A test whose work scales with a count that is not spelled out in the test, and that takes no derived budget from itself or a group around it, is a finding.
 * That count is a loop bound or array length that is not a literal, a loop or iteration over a collection that is not spelled out (an import, a call, a file listing), cases generated by `each` or a loop around the registration, or a read of a number of ticks.
 * @param file - The file's path, for the findings.
 * @param text - The file's source.
 * @returns The findings, in the order of their lines.
 */
export function auditTestFile(file: string, text: string): readonly Finding[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const scope = scopeOf(source);
  const findings: Finding[] = [];
  const report = (node: ts.Node, name: string, reason: string): void => {
    findings.push({
      file,
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      name,
      reason,
    });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const registration = registrationOf(node);
      const hook = ts.isIdentifier(node.expression) && HOOK_FUNCTIONS.has(node.expression.text);
      if (registration !== undefined || hook) {
        const label = node.arguments[0]?.getText().slice(0, 80) ?? "";
        for (const timeout of timeoutsOf(node)) {
          if (!isBudget(timeout, scope)) {
            report(node, label, `a timeout of ${timeout.getText()}, which ${BUDGET_HELPER} did not derive`);
          }
        }
      }
      if (registration?.kind === "test" && !budgeted(node, scope)) {
        const callback = node.arguments.find(
          (argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument),
        );
        const own = callback === undefined ? undefined : generatedWork(callback, scope);
        const cases =
          registration.cases !== undefined && !spelledOut(registration.cases, scope)
            ? `cases from ${registration.cases.getText()}`
            : undefined;
        const reason = own ?? cases ?? generatingAncestors(node, scope)[0];
        if (reason !== undefined) {
          report(node, node.arguments[0]?.getText().slice(0, 80) ?? "", `${reason}, with no ${BUDGET_HELPER} timeout`);
        }
      }
    }
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText() === "testTimeout" &&
      !isBudget(node.initializer, scope)
    ) {
      report(node, "testTimeout", `a testTimeout of ${node.initializer.getText()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return findings.toSorted((first, second) => first.line - second.line);
}
