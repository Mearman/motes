/**
 * A hand-designed layout for a common construct, which overrides the generic one: the tokens its block hides because its shape already shows them, what its tooltip says, and the source a new block of the kind is made from.
 */
export interface Layout {
  /** Token kinds the block does not show, such as the parentheses around an `if` condition. */
  readonly hide: readonly string[];
  /** What the block does, in a sentence. */
  readonly tooltip: string;
  /** A small program whose first statement is, or holds, a new block of the kind; `undefined` for kinds a palette never offers on their own. */
  readonly template: string | undefined;
}

const HEAD_PARENTHESES = ["OpenParenToken", "CloseParenToken"];

/** The hand-designed layouts, by syntax kind name. */
const LAYOUTS: Readonly<Record<string, Layout>> = {
  ArrayLiteralExpression: {
    hide: [],
    template: "[];",
    tooltip: "A list of values.",
  },
  ArrowFunction: {
    hide: [],
    template: "() => {};",
    tooltip: "A function written as parameters, an arrow and a body.",
  },
  AwaitExpression: {
    hide: [],
    template: "await value;",
    tooltip: "Waits for a promise and gives its value.",
  },
  BinaryExpression: {
    hide: [],
    template: "a + b;",
    tooltip: "Combines two values with an operator; edit the operator to change it.",
  },
  CallExpression: {
    hide: [],
    template: "f();",
    tooltip: "Calls a function with arguments.",
  },
  ClassDeclaration: {
    hide: [],
    template: "class Name {}",
    tooltip: "Declares a class: its fields, constructor and methods.",
  },
  DoStatement: {
    hide: HEAD_PARENTHESES,
    template: "do {} while (condition);",
    tooltip: "Runs its body, then again while the condition holds.",
  },
  ExportDeclaration: {
    hide: [],
    template: 'export { name } from "./module.ts";',
    tooltip: "Exports names from this module or another.",
  },
  ExpressionStatement: {
    hide: [],
    template: undefined,
    tooltip: "Evaluates an expression for its effect.",
  },
  ForInStatement: {
    hide: HEAD_PARENTHESES,
    template: "for (const key in object) {}",
    tooltip: "Runs its body once for each key of an object.",
  },
  ForOfStatement: {
    hide: HEAD_PARENTHESES,
    template: "for (const item of items) {}",
    tooltip: "Runs its body once for each item of an iterable.",
  },
  ForStatement: {
    hide: HEAD_PARENTHESES,
    template: "for (let index = 0; index < count; index++) {}",
    tooltip: "Runs its body while the condition holds, updating after each pass.",
  },
  FunctionDeclaration: {
    hide: [],
    template: "function name() {}",
    tooltip: "Declares a named function.",
  },
  IfStatement: {
    hide: HEAD_PARENTHESES,
    template: "if (condition) {}",
    tooltip: "Runs its body when the condition holds, otherwise the else part.",
  },
  ImportDeclaration: {
    hide: [],
    template: 'import { name } from "./module.ts";',
    tooltip: "Imports names from another module.",
  },
  InterfaceDeclaration: {
    hide: [],
    template: "interface Name {}",
    tooltip: "Declares the shape of an object type.",
  },
  ObjectLiteralExpression: {
    hide: [],
    template: "({});",
    tooltip: "An object of named properties.",
  },
  PrefixUnaryExpression: {
    hide: [],
    template: "!value;",
    tooltip: "Applies an operator to one value.",
  },
  PropertyAccessExpression: {
    hide: [],
    template: "object.member;",
    tooltip: "Reads a member of an object.",
  },
  ReturnStatement: {
    hide: [],
    template: "return value;",
    tooltip: "Ends the function and gives back a value.",
  },
  SourceFile: {
    hide: [],
    template: undefined,
    tooltip: "The whole program.",
  },
  SwitchStatement: {
    hide: HEAD_PARENTHESES,
    template: "switch (value) {}",
    tooltip: "Runs the clause whose case matches the value.",
  },
  TemplateExpression: {
    hide: [],
    template: "`text ${value}`;",
    tooltip: "A string with values written into it.",
  },
  TypeAliasDeclaration: {
    hide: [],
    template: "type Name = string;",
    tooltip: "Gives a type a name.",
  },
  VariableStatement: {
    hide: [],
    template: "const name = value;",
    tooltip: "Declares variables and their initial values.",
  },
  WhileStatement: {
    hide: HEAD_PARENTHESES,
    template: "while (condition) {}",
    tooltip: "Runs its body while the condition holds.",
  },
};

const NONE: ReadonlySet<string> = new Set();
const HIDDEN = new Map(
  Object.entries(LAYOUTS).map(([kind, layout]) => [kind, new Set(layout.hide)]),
);

/**
 * The hand-designed layout of a kind.
 * @param kind - A syntax kind name.
 * @returns The layout, or `undefined` when the kind uses the generic one.
 */
export function layoutOf(kind: string): Layout | undefined {
  return Object.hasOwn(LAYOUTS, kind) ? LAYOUTS[kind] : undefined;
}

/**
 * The token kinds a kind's block hides.
 * @param kind - A syntax kind name.
 * @returns The hidden token kinds, empty for the generic layout.
 */
export function hiddenTokensOf(kind: string): ReadonlySet<string> {
  return HIDDEN.get(kind) ?? NONE;
}

/**
 * Every kind with a hand-designed layout.
 * @returns Their names.
 */
export function designedKinds(): readonly string[] {
  return Object.keys(LAYOUTS);
}
