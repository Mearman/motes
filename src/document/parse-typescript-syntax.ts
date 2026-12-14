import { parser as javascript } from "@lezer/javascript";
import { childrenOf, commentsAndErrors, stringValue, textOf } from "./parse-lezer.ts";
import type { NodeLike as SyntaxNode } from "./parse-lezer.ts";
import type {
  Argument,
  Block,
  Clause,
  Entry,
  Expr,
  ExprShape,
  Imported,
  Range,
  Stmt,
  StmtShape,
  Syntax,
} from "./parse-syntax.ts";

/** What a node of the JavaScript grammar is called to a person who wrote it. */
const parser = javascript.configure({ dialect: "ts" });

const CONSTRUCTS: Readonly<Record<string, string>> = {
  ArrayPattern: "a destructuring pattern",
  AwaitExpression: "await",
  Block: "a block on its own",
  ClassDeclaration: "a class",
  ClassExpression: "a class",
  DebuggerStatement: "debugger",
  DoStatement: "a do-while loop",
  DynamicImport: "a dynamic import",
  FunctionDeclaration: "a function declaration",
  FunctionExpression: "a function expression",
  LabeledStatement: "a labelled statement",
  NewExpression: "new",
  ObjectPattern: "a destructuring pattern",
  PostfixExpression: "an increment or decrement",
  RegExp: "a regular expression",
  ReturnStatement: "return",
  SequenceExpression: "a comma expression",
  Spread: "a spread element",
  SwitchStatement: "a switch",
  TaggedTemplateExpression: "a tagged template",
  TemplateString: "a template literal",
  ThrowStatement: "throw",
  TryStatement: "try",
  WhileStatement: "a while loop",
  WithStatement: "a with statement",
  YieldExpression: "yield",
  AssignmentExpression: "an assignment inside an expression",
  ArrowFunction: "an arrow function",
  InstantiationExpression: "an instantiation expression",
  ImportDeclaration: "an import of this form",
  ExportDeclaration: "an export of this form",
  this: "this",
  super: "super",
  null: "null",
  VariableDeclaration: "a declaration of this form",
  ForStatement: "a for loop of this form",
};

const OPERATOR_NODES: ReadonlySet<string> = new Set([
  "ArithOp",
  "BitOp",
  "CompareOp",
  "LogicOp",
  "in",
  "instanceof",
  "satisfies",
]);

function annotationOf(text: string, node: SyntaxNode): string {
  return textOf(text, node).replace(/^:\s*/u, "").trim();
}

function construct(node: SyntaxNode): string {
  return CONSTRUCTS[node.name] ?? `a ${node.name} construct`;
}

/** Reads a program as the TypeScript grammar sees it: the dialect has type annotations only on the parameters and the result of a routine. */
class Reader {
  readonly #text: string;

  public constructor(text: string) {
    this.#text = text;
  }

  public program(node: SyntaxNode): Stmt[] {
    return this.statements(childrenOf(node));
  }

  public statements(nodes: readonly SyntaxNode[]): Stmt[] {
    return nodes.filter((node) => node.name !== ";").map((node) => this.statement(node));
  }

  public statement(node: SyntaxNode): Stmt {
    const range = { from: node.from, to: node.to };
    const done = (shape: StmtShape, head = node.to): Stmt => ({
      ...range,
      ...shape,
      head,
    });
    const kids = childrenOf(node);
    switch (node.name) {
      case "ExpressionStatement": {
        const [first] = kids;
        if (first === undefined || first.name === ";") {
          return done({ construct: "an empty statement", t: "unsupported" });
        }
        if (first.name === "AssignmentExpression") {
          const [target, operator, value] = childrenOf(first);
          if (target === undefined || operator === undefined || value === undefined) {
            return done({ construct: "an assignment of this form", t: "unsupported" });
          }

          return done({
            annotation: undefined,
            operator: textOf(this.#text, operator),
            t: "assignment",
            target: this.expression(target),
            value: this.expression(value),
          });
        }

        return done({ expr: this.expression(first), t: "expression" });
      }
      case "VariableDeclaration":
        return this.declaration(node, kids, done);
      case "IfStatement":
        return this.conditional(kids, done);
      case "ForStatement":
        return this.loop(kids, done);
      case "ImportDeclaration":
        return this.importing(kids, done);
      case "FunctionDeclaration":
        return this.defined(kids, done);
      case "BreakStatement":
        return done({ t: "break" });
      case "ContinueStatement":
        return done({ t: "continue" });
      case "ReturnStatement": {
        const value = kids.find((kid) => kid.name !== "return" && kid.name !== ";");

        return done({
          t: "return",
          value: value === undefined ? undefined : this.expression(value),
        });
      }
      case "ExportDeclaration": {
        const inner = kids.find((kid) => kid.name === "VariableDeclaration");

        return inner === undefined
          ? done({ construct: construct(node), t: "unsupported" })
          : done({ declaration: this.statement(inner), t: "export" });
      }
      default:
        return done({ construct: construct(node), t: "unsupported" });
    }
  }

  defined(kids: readonly SyntaxNode[], done: (shape: StmtShape, head?: number) => Stmt): Stmt {
    const [word, name, params, ...rest] = kids;
    const annotation = rest.find((kid) => kid.name === "TypeAnnotation");
    const body = rest.find((kid) => kid.name === "Block");
    if (
      word?.name !== "function" ||
      name?.name !== "VariableDefinition" ||
      params?.name !== "ParamList" ||
      body === undefined ||
      rest.some((kid) => kid !== annotation && kid !== body)
    ) {
      return done({ construct: "a function declaration", t: "unsupported" });
    }
    const names: string[] = [];
    const types: (string | undefined)[] = [];
    for (const part of childrenOf(params)) {
      if (part.name === "VariableDefinition") {
        names.push(textOf(this.#text, part));
        types.push(undefined);
      } else if (part.name === "TypeAnnotation" && types.length > 0) {
        types[types.length - 1] = annotationOf(this.#text, part);
      } else if (part.name !== "(" && part.name !== ")" && part.name !== ",") {
        return done({ construct: "a parameter of this form", t: "unsupported" });
      }
    }
    const block = this.block(body);

    return done(
      {
        body: block,
        decorators: [],
        name: textOf(this.#text, name),
        params: names,
        returns: annotation === undefined ? undefined : annotationOf(this.#text, annotation),
        t: "definition",
        types,
      },
      block.open,
    );
  }

  declaration(
    node: SyntaxNode,
    kids: readonly SyntaxNode[],
    done: (shape: StmtShape, head?: number) => Stmt,
  ): Stmt {
    const annotation = kids.find((kid) => kid.name === "TypeAnnotation");
    const [keyword, name, equals, value, ...rest] = kids.filter(
      (kid) => kid.name !== ";" && kid !== annotation,
    );
    if (
      keyword === undefined ||
      name?.name !== "VariableDefinition" ||
      (equals !== undefined && equals.name !== "Equals") ||
      rest.length > 0
    ) {
      return done({ construct: construct(node), t: "unsupported" });
    }

    return done({
      annotation: annotation === undefined ? undefined : annotationOf(this.#text, annotation),
      keyword: textOf(this.#text, keyword),
      name: textOf(this.#text, name),
      nameRange: { from: name.from, to: name.to },
      t: "declaration",
      value: value === undefined ? undefined : this.expression(value),
    });
  }

  conditional(kids: readonly SyntaxNode[], done: (shape: StmtShape, head?: number) => Stmt): Stmt {
    const clauses: Clause[] = [];
    let otherwise: Block | undefined;
    let rest = kids;
    for (;;) {
      const [, condition, consequent, elseWord, alternative] = rest;
      if (condition === undefined || consequent === undefined) {
        return done({ construct: "an if of this form", t: "unsupported" });
      }
      if (consequent.name !== "Block") {
        return done({ construct: "an if without braces", t: "unsupported" });
      }
      const body = this.block(consequent);
      clauses.push({
        body,
        from: consequent.from,
        to: consequent.to,
        when: this.expression(condition),
      });
      if (elseWord === undefined || alternative === undefined) {
        break;
      }
      if (alternative.name === "IfStatement") {
        rest = childrenOf(alternative);
        continue;
      }
      if (alternative.name !== "Block") {
        return done({ construct: "an else without braces", t: "unsupported" });
      }
      otherwise = this.block(alternative);
      break;
    }
    const [first] = clauses;

    return done({ clauses, otherwise, t: "if" }, first?.body.open ?? 0);
  }

  loop(kids: readonly SyntaxNode[], done: (shape: StmtShape, head?: number) => Stmt): Stmt {
    const [, spec, body] = kids;
    if (spec?.name !== "ForOfSpec" || body?.name !== "Block") {
      return done({
        construct: spec?.name === "ForInSpec" ? "a for-in loop" : "a for loop of this form",
        t: "unsupported",
      });
    }
    const parts = childrenOf(spec);
    const variable = parts.find((part) => part.name === "VariableDefinition");
    const keyword = parts.find((part) => part.name === "const" || part.name === "let");
    const of = parts.findIndex((part) => part.name === "of");
    const iterable = parts[of + 1];
    const block = this.block(body);
    if (variable === undefined || keyword === undefined || iterable === undefined) {
      return done({ construct: "a for loop of this form", t: "unsupported" });
    }

    return done(
      {
        body: block,
        iterable: this.expression(iterable),
        t: "for",
        variable: textOf(this.#text, variable),
      },
      block.open,
    );
  }

  importing(kids: readonly SyntaxNode[], done: (shape: StmtShape, head?: number) => Stmt): Stmt {
    const group = kids.find((kid) => kid.name === "ImportGroup");
    const source = kids.find((kid) => kid.name === "String");
    const parts = group === undefined ? [] : childrenOf(group);
    const aliased = parts.some((part) => part.name === "as");
    if (
      group === undefined ||
      source === undefined ||
      aliased ||
      kids.some((kid) => kid.name === "as")
    ) {
      return done({ construct: "an import of this form", t: "unsupported" });
    }
    const names: Imported[] = parts
      .filter((part) => part.name === "VariableDefinition")
      .map((part) => ({ from: part.from, name: textOf(this.#text, part), to: part.to }));

    return done({ names, source: stringValue(textOf(this.#text, source)), t: "import" });
  }

  block(node: SyntaxNode): Block {
    const kids = childrenOf(node);
    const open = kids.find((kid) => kid.name === "{");
    const close = kids.findLast((kid) => kid.name === "}");

    return {
      close: close?.from ?? node.to,
      column: undefined,
      items: this.statements(kids.filter((kid) => kid.name !== "{" && kid.name !== "}")),
      open: open?.to ?? node.from,
    };
  }

  /** The offset after the comma that follows a node, or the node's own end. */
  after(node: SyntaxNode): number {
    const next = node.nextSibling;

    return next?.name === "," ? next.to : node.to;
  }

  expression(node: SyntaxNode): Expr {
    const range: Range = { from: node.from, to: node.to };
    const plain = (shape: ExprShape): Expr => ({
      ...range,
      ...shape,
      parenthesised: false,
    });
    const unsupported = (): Expr => plain({ construct: construct(node), t: "unsupported" });
    const kids = childrenOf(node);
    switch (node.name) {
      case "Number":
        return plain({ t: "number", text: textOf(this.#text, node) });
      case "String": {
        const value = stringValue(textOf(this.#text, node));

        return value === undefined
          ? plain({ construct: "a string of this form", t: "unsupported" })
          : plain({ t: "string", value });
      }
      case "BooleanLiteral":
        return plain({ t: "boolean", value: textOf(this.#text, node) === "true" });
      case "VariableName":
        return plain({ name: textOf(this.#text, node), t: "name" });
      case "ParenthesizedExpression": {
        const [, inner] = kids;

        return inner === undefined
          ? unsupported()
          : { ...this.expression(inner), parenthesised: true, reach: node.to };
      }
      case "MemberExpression": {
        const [object, dot, property] = kids;
        if (object === undefined || dot?.name !== "." || property?.name !== "PropertyName") {
          return plain({
            construct: dot?.name === "?." ? "optional chaining" : "a computed member access",
            t: "unsupported",
          });
        }

        return plain({
          object: this.expression(object),
          property: textOf(this.#text, property),
          t: "member",
        });
      }
      case "CallExpression": {
        const [callee, list] = kids;
        if (callee === undefined || list?.name !== "ArgList") {
          return plain({ construct: "a call of this form", t: "unsupported" });
        }

        return plain({ args: this.args(list), callee: this.expression(callee), t: "call" });
      }
      case "ArrowFunction": {
        const [params, arrow, body] = kids;
        const names =
          params === undefined
            ? []
            : childrenOf(params).filter(
                (kid) => kid.name !== "(" && kid.name !== ")" && kid.name !== ",",
              );
        if (
          params?.name !== "ParamList" ||
          arrow?.name !== "Arrow" ||
          body === undefined ||
          names.some((kid) => kid.name !== "VariableDefinition")
        ) {
          return plain({ construct: "an arrow function of this form", t: "unsupported" });
        }

        return plain({
          block: body.name === "Block" ? this.block(body) : undefined,
          params: names.map((kid) => textOf(this.#text, kid)),
          result: body.name === "Block" ? undefined : this.expression(body),
          t: "function",
        });
      }
      case "ObjectExpression":
        return plain({
          entries: kids
            .filter((kid) => kid.name !== "{" && kid.name !== "}" && kid.name !== ",")
            .map((kid) => this.entry(kid)),
          t: "object",
        });
      case "ArrayExpression":
        return plain({
          items: kids
            .filter((kid) => kid.name !== "[" && kid.name !== "]" && kid.name !== ",")
            .map((kid) => this.expression(kid)),
          t: "list",
        });
      case "UnaryExpression": {
        const [operator, operand] = kids;

        return operator === undefined || operand === undefined
          ? unsupported()
          : plain({
              operand: this.expression(operand),
              operator: textOf(this.#text, operator),
              t: "unary",
            });
      }
      case "BinaryExpression": {
        const [left, operator, right] = kids;

        return left === undefined ||
          operator === undefined ||
          right === undefined ||
          !OPERATOR_NODES.has(operator.name)
          ? unsupported()
          : plain({
              left: this.expression(left),
              operator: textOf(this.#text, operator),
              right: this.expression(right),
              t: "binary",
            });
      }
      case "ConditionalExpression": {
        const [when, , then, , otherwise] = kids;

        return when === undefined || then === undefined || otherwise === undefined
          ? unsupported()
          : plain({
              otherwise: this.expression(otherwise),
              t: "conditional",
              then: this.expression(then),
              when: this.expression(when),
            });
      }
      default:
        return unsupported();
    }
  }

  args(list: SyntaxNode): Argument[] {
    return childrenOf(list)
      .filter((kid) => kid.name !== "(" && kid.name !== ")" && kid.name !== ",")
      .map((kid) => ({
        after: this.after(kid),
        from: kid.from,
        name: undefined,
        to: kid.to,
        value: this.expression(kid),
      }));
  }

  entry(node: SyntaxNode): Entry {
    const kids = childrenOf(node);
    const [key, colon, value] = kids;
    const range = { after: this.after(node), from: node.from, to: node.to };
    const valued = value === undefined ? undefined : this.expression(value);
    if (
      node.name !== "Property" ||
      colon?.name !== ":" ||
      key === undefined ||
      valued === undefined
    ) {
      return {
        ...range,
        key: undefined,
        value: {
          construct: "a property of this form",
          from: node.from,
          parenthesised: false,
          t: "unsupported",
          to: node.to,
        },
      };
    }
    const keyText = textOf(this.#text, key);

    return {
      ...range,
      key:
        key.name === "String"
          ? stringValue(keyText)
          : key.name === "PropertyDefinition"
            ? keyText
            : undefined,
      value: valued,
    };
  }
}

/**
 * Reads TypeScript with the JavaScript grammar of Lezer: the tree, the comments and the places it could not read, with exact offsets, with no WebAssembly.
 * @param text - The program.
 * @returns What the tree says of the text.
 */
export function typescriptSyntax(text: string): Syntax {
  const tree = parser.parse(text);
  const { comments, errors } = commentsAndErrors(tree, text);

  return { comments, errors, items: new Reader(text).program(tree.topNode) };
}
