import {
  ANYWHERE,
  ARITHMETIC_PRECEDENCE,
  LEVELS,
  PRECEDENCE,
  leftOperand,
  rightOperand,
} from "./print-precedence.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ExpressionTable, Printer } from "./print-context.ts";
import type { Language, Slot } from "./print-precedence.ts";
import type { Expression, ExpressionNode } from "./schema-nodes.ts";

/** The parts of the expression syntax that differ between the languages beyond spelling: every other kind of expression is a name, a call or a member read, written once for both. */
export interface ExpressionSyntax {
  /** The language. */
  readonly language: Language;
  /** The word or operator for `and`, with the spaces around it. */
  readonly and: string;
  /** What a comparison operator prints as. */
  readonly comparison: Readonly<Record<"!=" | "<" | "<=" | "==" | ">" | ">=", string>>;
  /** Prints the patch under a mote: a patch kind's own `at` of the mote's cell in TypeScript, where a mote has the fields of its kind in its type, and the mote's `cell` in Python, where it has not. */
  readonly cell: (node: ExpressionNode<"cell">, p: Printer, path: DocumentPath) => void;
  /** Prints a conditional value. */
  readonly cond: (node: ExpressionNode<"cond">, p: Printer, path: DocumentPath) => void;
  /** Prints a division: the operator `/` in TypeScript, a call of `divide` in Python, where `/` raises on a zero divisor. */
  readonly divide: (node: ExpressionNode<"arith">, p: Printer, path: DocumentPath) => void;
  /** The text of `false`. */
  readonly false: string;
  /** The prefix of `not`, with any space it needs. */
  readonly not: string;
  /** The word or operator for `or`, with the spaces around it. */
  readonly or: string;
  /** Prints a remainder: the operator `%` in TypeScript, a call of `fmod` in Python. */
  readonly rem: (node: ExpressionNode<"rem">, p: Printer, path: DocumentPath) => void;
  /** The text of `true`. */
  readonly true: string;
}

/**
 * Prints a call of an API function.
 * @param p - The printer.
 * @param name - The function's TypeScript name.
 * @param parts - What prints each argument.
 */
export function callApi(p: Printer, name: string, parts: readonly (() => void)[]): void {
  p.writer.write(`${p.api(name)}(`);
  separated(p, parts);
  p.writer.write(")");
}

/**
 * Prints parts one after another with a comma between.
 * @param p - The printer.
 * @param parts - What prints each.
 */
export function separated(p: Printer, parts: readonly (() => void)[]): void {
  parts.forEach((part, index) => {
    if (index > 0) {
      p.writer.write(", ");
    }
    part();
  });
}

/**
 * What prints an expression as an argument.
 * @param p - The printer.
 * @param node - The expression.
 * @param path - Its path.
 * @returns The printing.
 */
export function argument(p: Printer, node: Expression, path: DocumentPath): () => void {
  return () => {
    p.expression(node, path, ANYWHERE);
  };
}

/**
 * Prints a member call on an expression: `base.name(arguments)`.
 * @param p - The printer.
 * @param on - The expression it is read from and its path.
 * @param name - The member's TypeScript name.
 * @param parts - What prints each argument.
 */
export function callMember(
  p: Printer,
  on: Operand,
  name: string,
  parts: readonly (() => void)[],
): void {
  p.base(on.base, on.path);
  p.writer.write(`.${p.member(name)}(`);
  separated(p, parts);
  p.writer.write(")");
}

/** An expression a member is read from, with its path in the document. */
export interface Operand {
  /** The expression. */
  readonly base: Expression;
  /** Its path. */
  readonly path: DocumentPath;
}

/** An infix operator and what it applies to. */
export interface Infix {
  /** A kind of operand that is parenthesised whatever its level. */
  readonly avoid?: Slot["avoid"];
  /** The operator's level. */
  readonly level: number;
  /** The two operands. */
  readonly operands: readonly [Expression, Expression];
  /** The operator with the spaces around it. */
  readonly operator: string;
}

/**
 * Prints an infix operator over two expressions, left associative.
 * @param p - The printer.
 * @param path - The path of the operator's node.
 * @param form - The operands, the operator with the spaces around it, its level and any kind of operand that is parenthesised whatever its level.
 */
export function infix(p: Printer, path: DocumentPath, form: Infix): void {
  const { avoid, level, operands, operator } = form;
  const left = avoid === undefined ? leftOperand(level) : { ...leftOperand(level), avoid };
  const right = avoid === undefined ? rightOperand(level) : { ...rightOperand(level), avoid };
  p.expression(operands[0], [...path, "a"], left);
  p.writer.write(operator);
  p.expression(operands[1], [...path, "b"], right);
}

/**
 * The expression table of a language from its syntax.
 * @param syntax - What differs in the language.
 * @returns The table.
 */
export function expressionTable(syntax: ExpressionSyntax): ExpressionTable {
  const { language } = syntax;
  const notLevel = PRECEDENCE.not[language];
  const comparison = PRECEDENCE.cmp[language];

  return {
    all: (node, p) => {
      p.writer.write(`${p.name(node.kind)}.${p.member("all")}()`);
    },
    and: (node, p, path) => {
      infix(p, path, {
        avoid: "or",
        level: LEVELS.and,
        operands: [node.a, node.b],
        operator: syntax.and,
      });
    },
    arith: (node, p, path) => {
      if (node.op === "/") {
        syntax.divide(node, p, path);

        return;
      }
      infix(p, path, {
        level: ARITHMETIC_PRECEDENCE[node.op][language],
        operands: [node.a, node.b],
        operator: ` ${node.op} `,
      });
    },
    ascending: (node, p, path) => {
      callApi(p, "ascending", [argument(p, node.list, [...path, "list"])]);
    },
    at: (node, p, path) => {
      p.base(node.mote, [...path, "mote"]);
      p.writer.write(".position");
    },
    below: (node, p, path) => {
      callApi(p, "below", [argument(p, node.n, [...path, "n"])]);
    },
    best: (node, p, path) => {
      callMember(p, { base: node.list, path: [...path, "list"] }, "best", [
        () => {
          p.writer.write(p.fieldRef(node.kind, node.field));
        },
      ]);
    },
    byCell: (node, p) => {
      p.writer.write(`${p.name(node.kind)}.${p.member("byCell")}()`);
    },
    call: (node, p, path) => {
      p.writer.write(`${p.name(node.name)}(`);
      separated(
        p,
        node.args.map((arg, index) => argument(p, arg, [...path, "args", index])),
      );
      p.writer.write(")");
    },
    cell: syntax.cell,
    cellIndex: (node, p, path) => {
      callApi(p, "cellIndex", [argument(p, node.mote, [...path, "mote"])]);
    },
    cellOf: (node, p, path) => {
      callApi(p, "cellOf", [argument(p, node.point, [...path, "point"])]);
    },
    cellsWithin: (node, p, path) => {
      callApi(p, "cellsWithin", [
        argument(p, node.cell, [...path, "cell"]),
        argument(p, node.radius, [...path, "radius"]),
      ]);
    },
    centreOf: (node, p, path) => {
      callApi(p, "centreOf", [argument(p, node.cell, [...path, "cell"])]);
    },
    chance: (node, p, path) => {
      callApi(p, "chance", [argument(p, node.p, [...path, "p"])]);
    },
    choice: (node, p) => {
      p.writer.write(`${p.name(node.param)}.value ${syntax.comparison["=="]} ${p.string(node.is)}`);
    },
    cmp: (node, p, path) => {
      p.expression(node.a, [...path, "a"], rightOperand(comparison));
      p.writer.write(` ${syntax.comparison[node.op]} `);
      p.expression(node.b, [...path, "b"], rightOperand(comparison));
    },
    cond: syntax.cond,
    const: (node, p) => {
      p.writer.write(`${p.name(node.name)}.value`);
    },
    contains: (node, p, path) => {
      callApi(p, "includesValue", [
        argument(p, node.list, [...path, "list"]),
        argument(p, node.value, [...path, "value"]),
      ]);
    },
    coordinate: (node, p, path) => {
      callApi(p, "coordinate", [
        argument(p, node.at, [...path, "at"]),
        argument(p, node.axis, [...path, "axis"]),
      ]);
    },
    count: (node, p) => {
      callApi(p, "count", [
        () => {
          p.writer.write(p.name(node.kind));
        },
      ]);
    },
    countWhere: (node, p, path) => {
      callMember(p, { base: node.list, path: [...path, "list"] }, "countWhere", [
        () => {
          p.writer.write(p.fieldRef(node.kind, node.field));
        },
        argument(p, node.value, [...path, "value"]),
      ]);
    },
    false: (_node, p) => {
      p.writer.write(syntax.false);
    },
    firstOccupant: (node, p, path) => {
      callMember(p, { base: node.at, path: [...path, "at"] }, "firstOccupant", [
        () => {
          p.writer.write(p.name(node.kind));
        },
      ]);
    },
    fractalNoise: (node, p, path) => {
      callApi(p, "fractalNoise", [
        argument(p, node.seed, [...path, "seed"]),
        argument(p, node.point, [...path, "point"]),
        argument(p, node.octaves, [...path, "octaves"]),
      ]);
    },
    groupSizes: (node, p, path) => {
      callApi(p, "groupSizes", [
        argument(p, node.list, [...path, "list"]),
        argument(p, node.size, [...path, "size"]),
        argument(p, node.link, [...path, "link"]),
      ]);
    },
    infinity: (node, p) => {
      p.writer.write(`${node.negative === true ? "-" : ""}${p.api("INFINITY")}`);
    },
    item: (node, p, path) => {
      callApi(p, "itemAt", [
        argument(p, node.list, [...path, "list"]),
        argument(p, node.index, [...path, "index"]),
      ]);
    },
    length: (node, p, path) => {
      callApi(p, "lengthOf", [argument(p, node.list, [...path, "list"])]);
    },
    local: (node, p) => {
      p.writer.write(p.name(node.name));
    },
    math: (node, p, path) => {
      const parts = [argument(p, node.x, [...path, "x"])];
      if (node.y !== undefined) {
        parts.push(argument(p, node.y, [...path, "y"]));
      }
      callApi(p, node.fn, parts);
    },
    me: (_node, p) => {
      p.writer.write("me");
    },
    meanNearestNeighbour: (node, p, path) => {
      callApi(p, "meanNearestNeighbour", [
        argument(p, node.list, [...path, "list"]),
        argument(p, node.size, [...path, "size"]),
      ]);
    },
    minus: (node, p, path) => {
      callApi(p, "without", [
        argument(p, node.list, [...path, "list"]),
        argument(p, node.removed, [...path, "removed"]),
      ]);
    },
    motes: (node, p) => {
      callApi(p, "emptyMotes", [
        () => {
          p.writer.write(p.name(node.kind));
        },
      ]);
    },
    neighbours: (node, p, path) => {
      callMember(p, { base: node.of, path: [...path, "of"] }, "neighbours", []);
    },
    neighboursOf: (node, p, path) => {
      callApi(p, "neighboursOf", [argument(p, node.cell, [...path, "cell"])]);
    },
    not: (node, p, path) => {
      p.writer.write(syntax.not);
      p.expression(node.a, [...path, "a"], { min: notLevel });
    },
    numbers: (node, p, path) => {
      p.writer.write("[");
      separated(
        p,
        node.items.map((item, index) => argument(p, item, [...path, "items", index])),
      );
      p.writer.write("]");
    },
    occupantCount: (node, p, path) => {
      callMember(p, { base: node.at, path: [...path, "at"] }, "count", [
        () => {
          p.writer.write(p.name(node.kind));
        },
      ]);
    },
    occupantsAt: (node, p, path) => {
      p.writer.write(`${p.name(node.kind)}.${p.member("occupantsAt")}(`);
      p.expression(node.cell, [...path, "cell"], ANYWHERE);
      p.writer.write(")");
    },
    near: (node, p, path) => {
      callMember(p, { base: node.of, path: [...path, "of"] }, "near", [
        () => {
          p.writer.write(p.name(node.kind));
        },
        argument(p, node.radius, [...path, "radius"]),
      ]);
    },
    occupants: (node, p, path) => {
      callMember(p, { base: node.at, path: [...path, "at"] }, "occupants", [
        () => {
          p.writer.write(p.name(node.kind));
        },
      ]);
    },
    of: (node, p, path) => {
      p.base(node.mote, [...path, "mote"]);
      p.writer.write(`.${node.field}`);
    },
    or: (node, p, path) => {
      infix(p, path, {
        avoid: "and",
        level: LEVELS.or,
        operands: [node.a, node.b],
        operator: syntax.or,
      });
    },
    param: (node, p) => {
      p.writer.write(`${p.name(node.name)}.value`);
    },
    pick: (node, p, path) => {
      callApi(p, "pick", [argument(p, node.list, [...path, "list"])]);
    },
    pos: (node, p, path) => {
      callApi(
        p,
        "position",
        node.coords.map((coordinate, index) => argument(p, coordinate, [...path, "coords", index])),
      );
    },
    lightDelay: (node, p, path) => {
      callApi(p, "lightDelay", [
        argument(p, node.from, [...path, "from"]),
        argument(p, node.to, [...path, "to"]),
      ]);
    },
    linkDelays: (node, p, path) => {
      callApi(p, "linkDelays", [argument(p, node.channel, [...path, "channel"])]);
    },
    linkTargets: (node, p, path) => {
      callApi(p, "linkTargets", [argument(p, node.channel, [...path, "channel"])]);
    },
    orbitPosition: (node, p, path) => {
      callApi(p, "orbitPosition", [argument(p, node.cell, [...path, "cell"])]);
    },
    random: (_node, p) => {
      callApi(p, "random", []);
    },
    received: (node, p, path) => {
      callApi(p, "received", [argument(p, node.channel, [...path, "channel"])]);
    },
    moteAt: (node, p, path) => {
      p.writer.write(`${p.name(node.kind)}.at(`);
      p.expression(node.slot, [...path, "slot"], ANYWHERE);
      p.writer.write(")");
    },
    slot: (node, p, path) => {
      p.base(node.mote, [...path, "mote"]);
      p.writer.write(".slot");
    },
    woken: (node, p) => {
      callApi(p, "woken", [
        () => {
          p.writer.write(p.name(node.kind));
        },
      ]);
    },
    rem: syntax.rem,
    seed: (_node, p) => {
      callApi(p, "seed", []);
    },
    sum: (node, p, path) => {
      callMember(p, { base: node.list, path: [...path, "list"] }, "sum", [
        () => {
          p.writer.write(p.fieldRef(node.kind, node.field));
        },
      ]);
    },
    take: (node, p, path) => {
      callApi(p, "takeFirst", [
        argument(p, node.list, [...path, "list"]),
        argument(p, node.count, [...path, "count"]),
      ]);
    },
    tick: (_node, p) => {
      callApi(p, "tick", []);
    },
    total: (node, p) => {
      callApi(p, "total", [
        () => {
          p.writer.write(p.fieldRef(node.kind, node.field));
        },
      ]);
    },
    true: (_node, p) => {
      p.writer.write(syntax.true);
    },
    valueNoise: (node, p, path) => {
      callApi(p, "valueNoise", [
        argument(p, node.seed, [...path, "seed"]),
        argument(p, node.point, [...path, "point"]),
      ]);
    },
    within: (node, p, path) => {
      callMember(p, { base: node.of, path: [...path, "of"] }, "within", [
        argument(p, node.radius, [...path, "radius"]),
      ]);
    },
  };
}
