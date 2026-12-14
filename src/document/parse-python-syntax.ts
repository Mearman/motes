import { parser } from "@lezer/python";
import { reachOf } from "./parse-syntax.ts";
import { MappedNode, childrenOf, errorsOf, stringValue, textOf } from "./parse-lezer.ts";
import { squeeze } from "./parse-python-squeeze.ts";
import type { NodeLike as SyntaxNode } from "./parse-lezer.ts";
import type {
  Argument,
  Block,
  Clause,
  Decorator,
  Entry,
  Expr,
  ExprShape,
  Imported,
  Stmt,
  StmtShape,
  Syntax,
} from "./parse-syntax.ts";

/** What a node of the Python grammar is called to a person who wrote it. */
const CONSTRUCTS: Readonly<Record<string, string>> = {
  ArrayComprehensionExpression: "a comprehension",
  AssertStatement: "assert",
  AwaitExpression: "await",
  ClassDefinition: "a class",
  ComprehensionExpression: "a comprehension",
  ContinuedString: "adjacent string literals",
  DeleteStatement: "del",
  DictionaryComprehensionExpression: "a comprehension",
  Ellipsis: "an ellipsis",
  FormatString: "an f-string",
  FunctionDefinition: "a function definition",
  ImportStatement: "an import of this form",
  LambdaExpression: "a lambda",
  MatchStatement: "match",
  NamedExpression: "a walrus assignment",
  None: "None",
  PrintStatement: "print",
  RaiseStatement: "raise",
  ReturnStatement: "return",
  ScopeStatement: "a global or nonlocal declaration",
  SetComprehensionExpression: "a comprehension",
  SetExpression: "a set",
  TryStatement: "try",
  TypeDefinition: "a type alias",
  WhileStatement: "a while loop",
  WithStatement: "a with statement",
  YieldExpression: "yield",
  YieldStatement: "yield",
};

const OPERATOR_NODES: ReadonlySet<string> = new Set([
  "ArithOp",
  "BitOp",
  "CompareOp",
  "and",
  "in",
  "is",
  "not",
  "or",
]);
const TOKENS: ReadonlySet<string> = new Set(["(", ")", ",", "[", "]", "{", "}"]);

function annotationOf(text: string, node: SyntaxNode): string {
  return textOf(text, node)
    .replace(/^(?:->|:)\s*/u, "")
    .trim();
}

function construct(node: SyntaxNode): string {
  return CONSTRUCTS[node.name] ?? `a ${node.name} construct`;
}

/** Reads a program as the Python grammar sees it. */
class Reader {
  readonly #lineStarts: readonly number[];

  readonly #text: string;

  public constructor(text: string) {
    this.#text = text;
    this.#lineStarts = [0, ...Array.from(text.matchAll(/\n/gu), (match) => match.index + 1)];
  }

  statements(nodes: readonly SyntaxNode[]): Stmt[] {
    return nodes.flatMap((node) =>
      node.name === "StatementGroup"
        ? childrenOf(node)
            .filter((kid) => kid.name !== ";")
            .map((kid) => this.statement(kid))
        : [this.statement(node)],
    );
  }

  /** The end of a compound statement: the end of its last statement, not the line breaks the grammar includes. */
  endOf(last: Stmt | undefined, fallback: number): number {
    return last === undefined ? fallback : last.to;
  }

  statement(node: SyntaxNode): Stmt {
    const kids = childrenOf(node);
    const plain = (shape: StmtShape): Stmt => ({
      from: node.from,
      head: node.to,
      to: node.to,
      ...shape,
    });
    switch (node.name) {
      case "ExpressionStatement": {
        const [first] = kids;

        return first === undefined
          ? plain({ construct: "an empty statement", t: "unsupported" })
          : plain({ expr: this.expression(first), t: "expression" });
      }
      case "AssignStatement": {
        const annotation = kids.find((kid) => kid.name === "TypeDef");
        const [target, operator, value, ...rest] = kids.filter((kid) => kid !== annotation);
        if (
          target === undefined ||
          operator?.name !== "AssignOp" ||
          value === undefined ||
          rest.length > 0
        ) {
          return plain({ construct: "an assignment of this form", t: "unsupported" });
        }

        return plain({
          annotation: annotation === undefined ? undefined : annotationOf(this.#text, annotation),
          operator: "=",
          t: "assignment",
          target: this.expression(target),
          value: this.expression(value),
        });
      }
      case "UpdateStatement": {
        const [target, operator, value] = kids;

        return target === undefined || operator === undefined || value === undefined
          ? plain({ construct: "an update of this form", t: "unsupported" })
          : plain({
              annotation: undefined,
              operator: textOf(this.#text, operator),
              t: "assignment",
              target: this.expression(target),
              value: this.expression(value),
            });
      }
      case "PassStatement":
        return plain({ t: "pass" });
      case "IfStatement":
        return this.conditional(node, kids);
      case "ForStatement":
        return this.loop(node, kids);
      case "ImportStatement":
        return this.importing(node, kids);
      case "DecoratedStatement":
        return this.decorated(node, kids);
      case "FunctionDefinition":
        return this.defined(node, []);
      case "BreakStatement":
        return plain({ t: "break" });
      case "ContinueStatement":
        return plain({ t: "continue" });
      case "ReturnStatement": {
        const value = kids.find((kid) => kid.name !== "return");

        return plain({
          t: "return",
          value: value === undefined ? undefined : this.expression(value),
        });
      }
      default:
        return plain({ construct: construct(node), t: "unsupported" });
    }
  }

  conditional(node: SyntaxNode, kids: readonly SyntaxNode[]): Stmt {
    const clauses: Clause[] = [];
    let otherwise: Block | undefined;
    for (let index = 0; index < kids.length; index += 1) {
      const kid = kids[index];
      const next = kids[index + 1];
      const after = kids[index + 2];
      if (
        (kid?.name === "if" || kid?.name === "elif") &&
        next !== undefined &&
        after?.name === "Body"
      ) {
        const body = this.block(after);
        clauses.push({
          body,
          from: after.from,
          to: this.blockEnd(body, after.to),
          when: this.expression(next),
        });
        index += 2;
      } else if (kid?.name === "else" && next?.name === "Body") {
        otherwise = this.block(next);
        index += 1;
      }
    }
    const last = otherwise ?? clauses.at(-1)?.body;
    const [first] = clauses;

    return {
      clauses,
      from: node.from,
      head: first?.body.open ?? node.from,
      otherwise,
      t: "if",
      to: this.blockEnd(last, node.to),
    };
  }

  loop(node: SyntaxNode, kids: readonly SyntaxNode[]): Stmt {
    const [, variable, , iterable, body, ...rest] = kids;
    if (
      variable?.name !== "VariableName" ||
      iterable === undefined ||
      body?.name !== "Body" ||
      rest.length > 0
    ) {
      return {
        construct: "a for loop of this form",
        from: node.from,
        head: node.to,
        t: "unsupported",
        to: node.to,
      };
    }
    const block = this.block(body);

    return {
      body: block,
      from: node.from,
      head: block.open,
      iterable: this.expression(iterable),
      t: "for",
      to: this.blockEnd(block, node.to),
      variable: textOf(this.#text, variable),
    };
  }

  importing(node: SyntaxNode, kids: readonly SyntaxNode[]): Stmt {
    const [from, ...rest] = kids;
    const at = rest.findIndex((kid) => kid.name === "import");
    const names: Imported[] = rest
      .slice(at + 1)
      .filter((kid) => kid.name === "VariableName")
      .map((kid) => ({ from: kid.from, name: textOf(this.#text, kid), to: kid.to }));
    const aliased = rest.some((kid) => kid.name === "as" || kid.name === "*");
    if (from?.name !== "from" || at < 0 || aliased) {
      return {
        construct: construct(node),
        from: node.from,
        head: node.to,
        t: "unsupported",
        to: node.to,
      };
    }
    const source = this.#text.slice(from.to, rest[at]?.from ?? from.to).trim();

    return { from: node.from, head: node.to, names, source, t: "import", to: node.to };
  }

  decorated(node: SyntaxNode, kids: readonly SyntaxNode[]): Stmt {
    const decorators = kids
      .filter((kid) => kid.name === "Decorator")
      .map((kid) => this.decorator(kid));
    const definition = kids.find((kid) => kid.name === "FunctionDefinition");
    if (definition === undefined) {
      return this.failed(
        node,
        kids.some((kid) => kid.name === "ClassDefinition")
          ? "a decorated class"
          : "a decoration of this form",
      );
    }
    if (decorators.some((decorator) => decorator === undefined)) {
      return this.failed(node, "a decorator that is not a call");
    }

    return this.defined(
      node,
      decorators.filter((decorator) => decorator !== undefined),
      definition,
    );
  }

  failed(node: SyntaxNode, what: string): Stmt {
    return { construct: what, from: node.from, head: node.to, t: "unsupported", to: node.to };
  }

  defined(node: SyntaxNode, calls: readonly Decorator[], found?: SyntaxNode): Stmt {
    const definition = found ?? node;
    const [def, name, params, ...more] = childrenOf(definition);
    const returned = more.find((kid) => kid.name === "TypeDef");
    const body = more.find((kid) => kid.name === "Body");
    if (
      def?.name !== "def" ||
      name?.name !== "VariableName" ||
      params?.name !== "ParamList" ||
      body === undefined ||
      more.some((kid) => kid !== returned && kid !== body)
    ) {
      return this.failed(
        node,
        definition.firstChild?.name === "async" ? "async" : "a function definition of this form",
      );
    }
    const names: string[] = [];
    const types: (string | undefined)[] = [];
    for (const part of childrenOf(params)) {
      if (part.name === "VariableName") {
        names.push(textOf(this.#text, part));
        types.push(undefined);
      } else if (part.name === "TypeDef" && types.length > 0) {
        types[types.length - 1] = annotationOf(this.#text, part);
      } else if (!TOKENS.has(part.name)) {
        return this.failed(node, "a parameter of this form");
      }
    }
    const block = this.block(body);

    return {
      body: block,
      decorators: calls,
      from: node.from,
      head: calls.at(-1)?.call.to ?? block.open,
      name: textOf(this.#text, name),
      params: names,
      returns: returned === undefined ? undefined : annotationOf(this.#text, returned),
      t: "definition",
      to: this.blockEnd(block, node.to),
      types,
    };
  }

  decorator(node: SyntaxNode): Decorator | undefined {
    const [at, ...rest] = childrenOf(node);
    const list = rest.at(-1);
    const names = rest.filter((kid) => kid.name === "VariableName");
    const [first, ...others] = names;
    if (at === undefined || first === undefined || list?.name !== "ArgList") {
      return undefined;
    }
    let callee: Expr = {
      from: first.from,
      name: textOf(this.#text, first),
      parenthesised: false,
      t: "name",
      to: first.to,
    };
    for (const kid of others) {
      callee = {
        from: first.from,
        object: callee,
        parenthesised: false,
        property: textOf(this.#text, kid),
        t: "member",
        to: kid.to,
      };
    }

    return {
      at: at.from,
      call: {
        args: this.args(list),
        callee,
        from: first.from,
        parenthesised: false,
        t: "call",
        to: list.to,
      },
    };
  }

  /** The end of a block's last statement, or the fallback for an empty one. */
  blockEnd(block: Block | undefined, fallback: number): number {
    return this.endOf(block?.items.at(-1), fallback);
  }

  block(node: SyntaxNode): Block {
    const kids = childrenOf(node);
    const colon = kids.find((kid) => kid.name === ":");
    const items = this.statements(kids.filter((kid) => kid.name !== ":"));
    const [first] = items;
    const start = first === undefined ? undefined : first.from;
    const lineStart =
      start === undefined ? 0 : (this.#lineStarts.findLast((offset) => offset <= start) ?? 0);

    return {
      close: this.#text.length,
      column: start === undefined ? undefined : start - lineStart,
      items,
      open: colon?.to ?? node.from,
    };
  }

  after(node: SyntaxNode): number {
    const next = node.nextSibling;

    return next?.name === "," ? next.to : node.to;
  }

  expression(node: SyntaxNode): Expr {
    const plain = (shape: ExprShape): Expr => ({
      from: node.from,
      parenthesised: false,
      to: node.to,
      ...shape,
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
      case "Boolean":
        return plain({ t: "boolean", value: textOf(this.#text, node) === "True" });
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
          return plain({ construct: "an index or a slice", t: "unsupported" });
        }

        return plain({
          object: this.expression(object),
          property: textOf(this.#text, property),
          t: "member",
        });
      }
      case "CallExpression": {
        const [callee, list] = kids;

        return callee === undefined || list?.name !== "ArgList"
          ? unsupported()
          : plain({ args: this.args(list), callee: this.expression(callee), t: "call" });
      }
      case "LambdaExpression": {
        const [, params, , body] = kids;
        const names = params === undefined ? [] : childrenOf(params);

        return body === undefined || names.some((kid) => kid.name !== "VariableName")
          ? plain({ construct: "a lambda of this form", t: "unsupported" })
          : plain({
              block: undefined,
              params: names.map((kid) => textOf(this.#text, kid)),
              result: this.expression(body),
              t: "function",
            });
      }
      case "DictionaryExpression":
        return plain({ entries: this.entries(kids), t: "object" });
      case "ArrayExpression":
        return plain({
          items: kids.filter((kid) => !TOKENS.has(kid.name)).map((kid) => this.expression(kid)),
          t: "list",
        });
      case "TupleExpression":
        return plain({
          items: kids.filter((kid) => !TOKENS.has(kid.name)).map((kid) => this.expression(kid)),
          t: "tuple",
        });
      case "UnaryExpression": {
        const [operator, operand] = kids;

        if (operator === undefined || operand === undefined) {
          return unsupported();
        }
        const text = textOf(this.#text, operator);
        const inner = this.expression(operand);

        return text === "not"
          ? this.negated(node.from, inner)
          : plain({ operand: inner, operator: text, t: "unary" });
      }
      case "BinaryExpression": {
        const [left, ...rest] = kids;
        const right = rest.at(-1);
        const operators = rest.slice(0, -1);
        if (
          left === undefined ||
          right === undefined ||
          operators.length === 0 ||
          operators.some((kid) => !OPERATOR_NODES.has(kid.name))
        ) {
          return unsupported();
        }

        return plain({
          left: this.expression(left),
          operator: operators.map((kid) => textOf(this.#text, kid)).join(" "),
          right: this.expression(right),
          t: "binary",
        });
      }
      case "ConditionalExpression": {
        const [then, , when, , otherwise] = kids;

        return then === undefined || when === undefined || otherwise === undefined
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

  /**
   * `not` applied to an operand. Lezer's Python grammar binds `not` looser than `and` and `or`, where Python binds it tighter, so `not a or b` arrives as `not (a or b)`; an operand that is a bare `and` or `or` takes the `not` on its leftmost operand instead, which is what Python reads.
   * @param from - Where the `not` starts.
   * @param operand - What Lezer says it applies to.
   * @returns The expression.
   */
  negated(from: number, operand: Expr): Expr {
    if (
      operand.t === "binary" &&
      !operand.parenthesised &&
      (operand.operator === "and" || operand.operator === "or")
    ) {
      return { ...operand, from, left: this.negated(from, operand.left) };
    }

    return {
      from,
      operand,
      operator: "not",
      parenthesised: false,
      t: "unary",
      to: reachOf(operand),
    };
  }

  args(list: SyntaxNode): Argument[] {
    const kids = childrenOf(list).filter((kid) => kid.name !== "(" && kid.name !== ")");
    const found: Argument[] = [];
    for (let index = 0; index < kids.length; index += 1) {
      const kid = kids[index];
      if (kid === undefined || kid.name === ",") {
        continue;
      }
      const operator = kids[index + 1];
      const value = kids[index + 2];
      if (kid.name === "VariableName" && operator?.name === "AssignOp" && value !== undefined) {
        found.push({
          after: this.after(value),
          from: kid.from,
          name: textOf(this.#text, kid),
          to: value.to,
          value: this.expression(value),
        });
        index += 2;
      } else if (kid.name === "ArithOp" || kid.name === "*" || kid.name === "**") {
        const starred = kids[index + 1];
        found.push({
          after: kid.to,
          from: kid.from,
          name: undefined,
          to: starred?.to ?? kid.to,
          value: {
            construct: "a starred argument",
            from: kid.from,
            parenthesised: false,
            t: "unsupported",
            to: starred?.to ?? kid.to,
          },
        });
        index += 1;
      } else {
        found.push({
          after: this.after(kid),
          from: kid.from,
          name: undefined,
          to: kid.to,
          value: this.expression(kid),
        });
      }
    }

    return found;
  }

  entries(kids: readonly SyntaxNode[]): Entry[] {
    const parts = kids.filter((kid) => kid.name !== "{" && kid.name !== "}");
    const found: Entry[] = [];
    for (let index = 0; index < parts.length; index += 1) {
      const key = parts[index];
      const colon = parts[index + 1];
      const value = parts[index + 2];
      if (key === undefined || key.name === ",") {
        continue;
      }
      if (colon?.name !== ":" || value === undefined) {
        found.push({
          after: key.to,
          from: key.from,
          key: undefined,
          to: key.to,
          value: {
            construct: "a dictionary entry of this form",
            from: key.from,
            parenthesised: false,
            t: "unsupported",
            to: key.to,
          },
        });
        continue;
      }
      found.push({
        after: this.after(value),
        from: key.from,
        key: key.name === "String" ? stringValue(textOf(this.#text, key)) : undefined,
        to: value.to,
        value: this.expression(value),
      });
      index += 2;
    }

    return found;
  }
}

/**
 * Reads Python with the Python grammar of Lezer: the tree, the comments and the places it could not read, with exact offsets, with no WebAssembly. The grammar is given the program without its comments and blank lines (see `squeeze`) and its offsets are mapped back to the program's own text.
 * @param text - The program.
 * @returns What the tree says of the text.
 */
export function pythonSyntax(text: string): Syntax {
  const squeezed = squeeze(text);
  const tree = parser.parse(squeezed.text);
  const root = new MappedNode(tree.topNode, squeezed.original);

  return {
    comments: squeezed.comments,
    errors: errorsOf(tree).map((range) => ({
      from: squeezed.original(range.from),
      to: Math.min(
        Math.max(squeezed.original(range.to), squeezed.original(range.from) + 1),
        text.length,
      ),
    })),
    items: new Reader(text).statements(childrenOf(root)),
  };
}
