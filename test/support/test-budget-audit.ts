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
const MODIFIERS: ReadonlySet<string> = new Set([
  "concurrent",
  "fails",
  "only",
  "sequential",
  "skip",
]);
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
/** The imports whose collections grow as models, documents and cases are added: the engine's list of models, the app's catalogue of them, the printed corpus and a directory listing. A loop over one is a loop over every model or document there is. */
const REGISTRIES: ReadonlySet<string> = new Set([
  "corpusCases",
  "listModels",
  "models",
  "readdirSync",
]);
/** How many characters of a test's name a finding shows. */
const NAME_PREVIEW_LENGTH = 80;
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
  /** The top-level functions that derive a budget with the helper, so a file may name how it counts its work once and call that. */
  readonly budgetFunctions: ReadonlySet<string>;
  /** The names of the project's own code that the file reaches: what it imports from a relative path or a workspace package, and the functions it declares at its top level. A call of one is work the test does, where a call of the platform or the test runner is not. */
  readonly project: ReadonlySet<string>;
}

/** A value an import declaration brings in. */
interface ImportedValue {
  /** The local name. */
  readonly name: string;
  /** Whether it comes from the project's own code: a relative path or a workspace package. */
  readonly own: boolean;
  /** Whether it is the budget helper, from its module. */
  readonly budgetHelper: boolean;
}

/**
 * Reads the values an import declaration brings in, leaving out what is only a type.
 * @param statement - The declaration, whose module is a string literal.
 * @returns The values.
 */
function importedValues(statement: ts.ImportDeclaration): readonly ImportedValue[] {
  const { importClause: clause, moduleSpecifier } = statement;
  if (clause === undefined || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) {
    return [];
  }
  const module = ts.isStringLiteral(moduleSpecifier) ? moduleSpecifier.text : "";
  const own = /^\.|^@mearman\//u.test(module);
  const plain = (name: string): ImportedValue => ({ budgetHelper: false, name, own });
  const { name, namedBindings: bindings } = clause;
  const values = name === undefined ? [] : [plain(name.text)];
  if (bindings === undefined) {
    return values;
  }
  if (ts.isNamespaceImport(bindings)) {
    return [...values, plain(bindings.name.text)];
  }

  return [
    ...values,
    ...bindings.elements
      .filter((element) => !element.isTypeOnly)
      .map((element) => ({
        budgetHelper:
          (element.propertyName ?? element.name).text === BUDGET_HELPER &&
          basename(module) === BUDGET_MODULE,
        name: element.name.text,
        own,
      })),
  ];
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
  const project = new Set<string>();
  const budgetFunctions = new Set<string>();
  const callsHelper = (node: ts.Node): boolean =>
    (ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      budgetNames.has(node.expression.text)) ||
    (ts.forEachChild(node, (child) => (callsHelper(child) ? true : undefined)) ?? false);
  const declare = (
    name: string,
    initializer: ts.Expression | undefined,
    isConst: boolean,
  ): void => {
    if (
      initializer !== undefined &&
      (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
    ) {
      project.add(name);
      if (callsHelper(initializer)) {
        budgetFunctions.add(name);
      }
    }
    if (isConst && initializer !== undefined) {
      constants.set(name, [...(constants.get(name) ?? []), initializer]);
    } else {
      opaque.add(name);
    }
  };
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      for (const binding of importedValues(statement)) {
        imported.add(binding.name);
        if (binding.own) {
          project.add(binding.name);
        }
        if (binding.budgetHelper) {
          budgetNames.add(binding.name);
        }
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      opaque.add(statement.name.text);
      project.add(statement.name.text);
      if (callsHelper(statement)) {
        budgetFunctions.add(statement.name.text);
      }
    } else if (ts.isVariableStatement(statement)) {
      const isConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          declare(declaration.name.text, declaration.initializer, isConst);
        }
      }
    }
  }

  return { budgetFunctions, budgetNames, constants, imported, opaque, project };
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
    if (
      ts.isPropertyAccessExpression(inner.expression) &&
      PURE_METHODS.has(inner.expression.name.text)
    ) {
      return (
        same(inner.expression.expression) && inner.arguments.every((argument) => same(argument))
      );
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
 * Whether an expression names something the file declares at its top level or imports, apart from the members it reads.
 * @param expression - The expression.
 * @param scope - The file's scope.
 * @returns Whether a top-level name appears in it.
 */
function namesTopLevel(expression: ts.Node, scope: Scope): boolean {
  if (ts.isIdentifier(expression)) {
    const member =
      ts.isPropertyAccessExpression(expression.parent) && expression.parent.name === expression;

    return (
      !member &&
      (scope.constants.has(expression.text) ||
        scope.imported.has(expression.text) ||
        scope.opaque.has(expression.text))
    );
  }

  return (
    ts.forEachChild(expression, (child) => (namesTopLevel(child, scope) ? true : undefined)) ??
    false
  );
}

/**
 * Whether a loop's bound is a count the file keeps apart from the loop: a number or a collection's size that the file names at its top level or imports, where a literal, the length of a collection spelled out, and a size the test works out for itself are not.
 * @param bound - The expression that ends the loop or sizes the array.
 * @param scope - The file's scope.
 * @returns Whether the bound is generated.
 */
function generatedBound(bound: ts.Expression, scope: Scope): boolean {
  const inner = unwrapped(bound);
  if (ts.isNumericLiteral(inner)) {
    return false;
  }
  if (
    ts.isPropertyAccessExpression(inner) &&
    inner.name.text === "length" &&
    spelledOut(inner.expression, scope)
  ) {
    return false;
  }

  return namesTopLevel(inner, scope);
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

/**
 * Whether a node calls the project's own code anywhere inside it.
 * A loop that only reshapes values the test already holds does little work however many times it runs, so only a loop that calls the project's code is work that follows its count.
 * @param node - The node to search.
 * @param scope - The file's scope.
 * @returns Whether a call inside starts from a name in `scope.project`.
 */
function callsProject(node: ts.Node | undefined, scope: Scope): boolean {
  if (node === undefined) {
    return false;
  }
  if (ts.isCallExpression(node)) {
    const start = root(node.expression);
    if (ts.isIdentifier(start) && scope.project.has(start.text)) {
      return true;
    }
  }

  return ts.forEachChild(node, (child) => (callsProject(child, scope) ? true : undefined)) ?? false;
}

/**
 * Whether an expression reads a registry, directly or through the top-level constants it names.
 * @param expression - The expression.
 * @param scope - The file's scope.
 * @param followed - The names being followed, so a name that refers to itself ends the search.
 * @returns Whether a name in `REGISTRIES` that the file imports appears in it.
 */
function mentionsRegistry(
  expression: ts.Node,
  scope: Scope,
  followed: ReadonlySet<string> = new Set(),
): boolean {
  if (ts.isIdentifier(expression)) {
    const member =
      ts.isPropertyAccessExpression(expression.parent) && expression.parent.name === expression;
    if (member) {
      return false;
    }
    if (REGISTRIES.has(expression.text) && scope.imported.has(expression.text)) {
      return true;
    }
    const declared = scope.constants.get(expression.text);
    if (declared === undefined || followed.has(expression.text)) {
      return false;
    }
    const next = new Set(followed).add(expression.text);

    return declared.some((found) => mentionsRegistry(found, scope, next));
  }

  return (
    ts.forEachChild(expression, (child) =>
      mentionsRegistry(child, scope, followed) ? true : undefined,
    ) ?? false
  );
}

/** A count of ticks by its name: `ticks`, `TICKS`, `baselineTicks`, `WARM_UP_TICKS`, `PROBED_TICKS`. */
const TICKS_NAME = /(?:^|[_a-z])ticks$/iu;

/**
 * Finds why the work inside a node is a generated count, if it is.
 * The nested registrations are left out, since each is judged on its own.
 * @param body - The node to search.
 * @param scope - The file's scope.
 * @param locals - The names the test declares for itself, parameters and variables: a `ticks` the test is handed or works out is a value under test and not a count of steps the test takes.
 * @returns The reason, or `undefined` when no count scales the work.
 */
function generatedWork(
  body: ts.Node,
  scope: Scope,
  locals: ReadonlySet<string>,
): string | undefined {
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
      mentionsRegistry(node.expression, scope) &&
      callsProject(node.statement, scope)
    ) {
      reason = `a loop over ${node.expression.getText()}`;
    } else if (ts.isCallExpression(node)) {
      const { expression } = node;
      if (
        ts.isPropertyAccessExpression(expression) &&
        ITERATIONS.has(expression.name.text) &&
        mentionsRegistry(expression.expression, scope) &&
        node.arguments.some((argument) => callsProject(argument, scope))
      ) {
        reason = `${expression.name.text} over ${expression.expression.getText()}`;
      } else if (dottedName(expression) === "Array.from") {
        const [first] = node.arguments;
        const literal = first === undefined ? undefined : unwrapped(first);
        const length =
          literal !== undefined && ts.isObjectLiteralExpression(literal)
            ? lengthOf(literal)
            : undefined;
        const mapper = node.arguments[1];
        if (length !== undefined && generatedBound(length, scope) && callsProject(mapper, scope)) {
          reason = `an array of ${length.getText()}`;
        } else if (
          length === undefined &&
          first !== undefined &&
          mentionsRegistry(first, scope) &&
          callsProject(mapper, scope)
        ) {
          reason = `an array from ${first.getText()}`;
        }
      }
    } else if (
      (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) &&
      TICKS_NAME.test(lastName(node) ?? "") &&
      !(ts.isIdentifier(node) && locals.has(node.text)) &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
      callsProject(body, scope)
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
 * Collects the names a function declares for itself: its parameters and every variable declared inside it, destructured or not.
 * @param fn - The function.
 * @returns The names.
 */
function declaredIn(fn: ts.Node): ReadonlySet<string> {
  const names = new Set<string>();
  const bind = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) {
      names.add(name.text);

      return;
    }
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) {
        bind(element.name);
      }
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isParameter(node) || ts.isVariableDeclaration(node)) {
      bind(node.name);
    }
    ts.forEachChild(node, visit);
  };
  visit(fn);

  return names;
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
 * Whether an expression is a call of the budget helper, a call of a function of the file that derives its result with the helper, or a constant declared as either.
 * @param expression - The expression.
 * @param scope - The file's scope.
 * @returns Whether it is derived by the helper.
 */
function isBudget(expression: ts.Expression, scope: Scope): boolean {
  const inner = unwrapped(expression);
  if (ts.isCallExpression(inner)) {
    return (
      ts.isIdentifier(inner.expression) &&
      (scope.budgetNames.has(inner.expression.text) ||
        scope.budgetFunctions.has(inner.expression.text))
    );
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
    (argument) =>
      ts.isArrowFunction(unwrapped(argument)) || ts.isFunctionExpression(unwrapped(argument)),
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
  for (let parent = node.parent; !ts.isSourceFile(parent); parent = parent.parent) {
    if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
      if (mentionsRegistry(parent.expression, scope)) {
        reasons.push(`registered in a loop over ${parent.expression.getText()}`);
      }
    } else if (ts.isForStatement(parent) && countsToGenerated(parent, scope)) {
      reasons.push(`registered in a loop to ${parent.condition?.getText() ?? "no end"}`);
    } else if (ts.isCallExpression(parent)) {
      const registration = registrationOf(parent);
      if (registration?.kind === "group" && registration.cases !== undefined) {
        if (mentionsRegistry(registration.cases, scope)) {
          reasons.push(`in a group of cases from ${registration.cases.getText()}`);
        }
      } else if (
        ts.isPropertyAccessExpression(parent.expression) &&
        ITERATIONS.has(parent.expression.name.text) &&
        mentionsRegistry(parent.expression.expression, scope)
      ) {
        reasons.push(
          `registered in ${parent.expression.name.text} over ${parent.expression.expression.getText()}`,
        );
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
  for (let parent: ts.Node = node; !ts.isSourceFile(parent); parent = parent.parent) {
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
 * A timeout that the budget helper did not derive is a finding wherever it stands, so no test carries a bare number. A test whose work follows a count, and that takes no derived budget from itself or from a group around it, is a finding too.
 * A count scales a test's work when one of these holds. A loop runs to a number or an array has a length that the file names at its top level or imports, where a literal and the length of a collection spelled out in the file are not counts. A loop, an iteration, a set of cases from `each` or a loop around the registration runs over a registry (`REGISTRIES`: the models, the printed corpus, a directory listing) and calls the project's own code. The test reads a number of ticks as a value, not as a call of a method that works one out and not as a parameter or a variable it declares itself, and calls the project's own code.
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
        const label = node.arguments[0]?.getText().slice(0, NAME_PREVIEW_LENGTH) ?? "";
        for (const timeout of timeoutsOf(node)) {
          if (!isBudget(timeout, scope)) {
            report(
              node,
              label,
              `a timeout of ${timeout.getText()}, which ${BUDGET_HELPER} did not derive`,
            );
          }
        }
      }
      if (registration?.kind === "test" && !budgeted(node, scope)) {
        const callback = node.arguments.find(
          (argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument),
        );
        const own =
          callback === undefined ? undefined : generatedWork(callback, scope, declaredIn(callback));
        const works = callsProject(callback, scope);
        const cases =
          works && registration.cases !== undefined && mentionsRegistry(registration.cases, scope)
            ? `cases from ${registration.cases.getText()}`
            : undefined;
        const reason = own ?? cases ?? (works ? generatingAncestors(node, scope)[0] : undefined);
        if (reason !== undefined) {
          report(
            node,
            node.arguments[0]?.getText().slice(0, NAME_PREVIEW_LENGTH) ?? "",
            `${reason}, with no ${BUDGET_HELPER} timeout`,
          );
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
