import { declarationNumber } from "./print-literals.ts";
import { EMPTY_LIST_TYPE, mayDraw, isEmptyList } from "./print-context.ts";
import { argument, callApi, expressionTable, separated } from "./print-expressions.ts";
import { ANYWHERE, LEVELS, PRECEDENCE, rightOperand } from "./print-precedence.ts";
import { suite } from "./print-python-suite.ts";
import { pythonDeclarations } from "./print-python-declarations.ts";
import type { Dialect, StatementTable } from "./print-context.ts";
import type { ExpressionSyntax } from "./print-expressions.ts";

/** The longest an import line is before it is written one name to a line. */
const MAX_LINE = 100;

const SYNTAX: ExpressionSyntax = {
  and: " and ",
  cell: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(".cell");
  },
  comparison: { "!=": "!=", "<": "<", "<=": "<=", "==": "==", ">": ">", ">=": ">=" },
  cond: (node, p, path) => {
    const level = PRECEDENCE.cond.python;
    p.expression(node.then, [...path, "then"], { min: level + 1 });
    p.writer.write(" if ");
    p.expression(node.when, [...path, "when"], { min: level + 1 });
    p.writer.write(" else ");
    p.expression(node.otherwise, [...path, "otherwise"], { min: level });
  },
  divide: (node, p, path) => {
    callApi(p, "divide", [
      argument(p, node.a, [...path, "a"]),
      argument(p, node.b, [...path, "b"]),
    ]);
  },
  false: "False",
  language: "python",
  not: "not ",
  or: " or ",
  rem: (node, p, path) => {
    callApi(p, "fmod", [argument(p, node.a, [...path, "a"]), argument(p, node.b, [...path, "b"])]);
  },
  true: "True",
};

/** What ends a statement that is a call. */
const END = "";

/** The members of a signal in the order its call names them. */
const EMISSION = ["channel", "kind", "source", "target", "arrives", "value"] as const;

const STATEMENTS: StatementTable = {
  append: (node, p, path) => {
    p.writer.write(`${p.name(node.name)} = `);
    callApi(p, "withAppended", [
      () => {
        p.writer.write(p.name(node.name));
      },
      argument(p, node.value, [...path, "value"]),
    ]);
  },
  assign: (node, p, path) => {
    p.writer.write(`${p.name(node.name)} = `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
  },
  break: (_node, p) => {
    p.writer.write("break");
  },
  bump: (node, p, path) => {
    p.writer.write(`${p.name(node.name)} += `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
  },
  change: (node, p, path) => {
    const w = p.writer;
    const ref = p.fieldRef(p.requireKind(node.mote), node.field);
    const value = (): void => {
      p.expression(node.value, [...path, "value"], rightOperand(LEVELS.additive));
    };
    if (mayDraw(node.mote)) {
      const target = p.temporary("target");
      w.write(`${target} = `);
      p.expression(node.mote, [...path, "mote"], ANYWHERE);
      w.newline();
      w.write(`${target}.set(${ref}, ${target}.${node.field} + `);
      value();
      w.write(")");

      return;
    }
    p.base(node.mote, [...path, "mote"]);
    w.write(`.set(${ref}, `);
    w.muted(() => {
      p.base(node.mote, [...path, "mote"]);
    });
    w.write(`.${node.field} + `);
    value();
    w.write(")");
  },
  comment: (node, p) => {
    p.writer.write(p.writer.commentText(node.text));
  },
  continue: (_node, p) => {
    p.writer.write("continue");
  },
  die: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(".die()");
  },
  clearDrawing: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("clearDrawing")}()`);
  },
  penColour: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("setPenColour")}(`);
    p.expression(node.colour, [...path, "colour"], ANYWHERE);
    p.writer.write(")");
  },
  penDown: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("penDown")}()`);
  },
  penUp: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("penUp")}()`);
  },
  penWidth: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("setPenWidth")}(`);
    p.expression(node.width, [...path, "width"], ANYWHERE);
    p.writer.write(")");
  },
  emit: (node, p, path) => {
    const w = p.writer;
    w.write(`${p.api("emit")}(`);
    separated(
      p,
      EMISSION.map((key) => () => {
        w.write(`${key}=`);
        p.expression(node[key], [...path, key], ANYWHERE);
      }),
    );
    w.write(")");
  },
  each: (node, p, path) => {
    p.writer.write(`for ${p.name(node.var)} in `);
    p.expression(node.list, [...path, "list"], ANYWHERE);
    p.scoped(() => {
      p.bind(node.var, p.moteKind(node.list));
      suite(p, node.body, [...path, "body"]);
    });
  },
  focus: (node, p, path) => {
    callApi(p, "focus", [
      argument(p, node.id, [...path, "id"]),
      argument(p, node.at, [...path, "at"]),
      argument(p, node.radius, [...path, "radius"]),
    ]);
    p.writer.write(END);
  },
  if: (node, p, path) => {
    const w = p.writer;
    node.clauses.forEach((clause, index) => {
      const at = [...path, "clauses", index];
      if (index > 0) {
        w.write("elif ");
      } else {
        w.write("if ");
      }
      p.expression(clause.when, [...at, "when"], ANYWHERE);
      suite(p, clause.body, [...at, "body"]);
      if (index < node.clauses.length - 1 || node.otherwise.length > 0) {
        w.newline();
      }
    });
    if (node.otherwise.length > 0) {
      w.write("else");
      suite(p, node.otherwise, [...path, "otherwise"]);
    }
  },
  invoke: (node, p, path) => {
    p.writer.write(`${p.name(node.name)}(`);
    separated(
      p,
      node.args.map((arg, index) => argument(p, arg, [...path, "args", index])),
    );
    p.writer.write(")");
  },
  let: (node, p, path) => {
    const type = isEmptyList(node.value) ? `: ${EMPTY_LIST_TYPE.python}` : "";
    p.writer.write(`${p.name(node.name)}${type} = `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
    p.bind(node.name, p.moteKind(node.value));
  },
  move: (node, p, path) => {
    p.writer.write(`me.${p.member("moveTo")}(`);
    p.expression(node.to, [...path, "to"], ANYWHERE);
    p.writer.write(")");
  },
  repeat: (node, p, path) => {
    p.writer.write(`for ${p.name(node.var)} in `);
    callApi(p, "range", [argument(p, node.count, [...path, "count"])]);
    p.scoped(() => {
      p.bind(node.var, undefined);
      suite(p, node.body, [...path, "body"]);
    });
  },
  repeatUntil: (node, p, path) => {
    p.writer.write(
      `for ${p.name(node.var)} in ${p.api("attempts")}(${declarationNumber(node.limit)}, lambda: `,
    );
    p.expression(node.until, [...path, "until"], ANYWHERE);
    p.writer.write(")");
    p.scoped(() => {
      p.bind(node.var, undefined);
      suite(p, node.body, [...path, "body"]);
    });
  },
  set: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.set(${p.fieldRef(p.requireKind(node.mote), node.field)}, `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
    p.writer.write(")");
  },
  setItem: (node, p, path) => {
    p.writer.write(`${p.name(node.name)} = `);
    callApi(p, "withItemAt", [
      () => {
        p.writer.write(p.name(node.name));
      },
      argument(p, node.index, [...path, "index"]),
      argument(p, node.value, [...path, "value"]),
    ]);
  },
  spawn: (node, p, path) => {
    const w = p.writer;
    w.write(`${p.api("spawn")}(${p.name(node.kind)}, {`);
    node.fields.forEach((entry, index) => {
      if (index > 0) {
        w.write(", ");
      }
      w.write(`${p.string(entry.field)}: `);
      p.expression(entry.value, [...path, "fields", index, "value"], ANYWHERE);
    });
    w.write("}, ");
    p.expression(node.at, [...path, "at"], ANYWHERE);
    w.write(")");
  },
  stop: (_node, p) => {
    p.writer.write("return");
  },
  watermark: (node, p, path) => {
    callApi(p, "watermark", [
      () => {
        p.writer.write(p.name(node.kind));
      },
      argument(p, node.cell, [...path, "cell"]),
      argument(p, node.tick, [...path, "tick"]),
    ]);
    p.writer.write(END);
  },
  transfer: (node, p, path) => {
    callApi(p, "transfer", [
      () => {
        p.writer.write(p.fieldRef(node.kind, node.field));
      },
      argument(p, node.from, [...path, "from"]),
      argument(p, node.to, [...path, "to"]),
      argument(p, node.amount, [...path, "amount"]),
    ]);
  },
};

/** How the document prints as Python. */
export const PYTHON: Dialect = {
  comment: "#",
  declarations: pythonDeclarations,
  expressions: expressionTable(SYNTAX),
  gap: "  ",
  footer: (model) => `build = ${model}.build`,
  imports: (names, specifier) => {
    const line = `from ${specifier} import ${names.join(", ")}`;

    return line.length <= MAX_LINE
      ? [line]
      : [`from ${specifier} import (`, ...names.map((name) => `    ${name},`), ")"];
  },
  indent: "    ",
  module: "motes.model",
  language: "python",
  statements: STATEMENTS,
};
