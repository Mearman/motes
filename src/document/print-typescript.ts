import { EMPTY_LIST_TYPE, mayDraw, isEmptyList } from "./print-context.ts";
import { declarationNumber, stringLiteral } from "./print-literals.ts";
import { argument, callApi, expressionTable, infix, separated } from "./print-expressions.ts";
import {
  ANYWHERE,
  ARITHMETIC_PRECEDENCE,
  LEVELS,
  PRECEDENCE,
  rightOperand,
} from "./print-precedence.ts";
import { typescriptDeclarations } from "./print-typescript-declarations.ts";
import type { Dialect, StatementTable } from "./print-context.ts";
import type { ExpressionSyntax } from "./print-expressions.ts";

/** The longest an import line is before it is written one name to a line. */
const MAX_LINE = 100;

const SYNTAX: ExpressionSyntax = {
  and: " && ",
  cell: (node, p, path) => {
    const { patch } = p;
    if (patch === undefined) {
      throw new Error("the document holds a cell where there is no patches kind");
    }
    p.writer.write(`${p.name(patch.id)}.at(`);
    callApi(p, "cellIndex", [argument(p, node.mote, [...path, "mote"])]);
    p.writer.write(")");
  },
  comparison: { "!=": "!==", "<": "<", "<=": "<=", "==": "===", ">": ">", ">=": ">=" },
  cond: (node, p, path) => {
    const level = PRECEDENCE.cond.typescript;
    p.expression(node.when, [...path, "when"], { min: level + 1 });
    p.writer.write(" ? ");
    p.expression(node.then, [...path, "then"], { min: level + 1 });
    p.writer.write(" : ");
    p.expression(node.otherwise, [...path, "otherwise"], { min: level });
  },
  divide: (node, p, path) => {
    infix(p, path, {
      level: ARITHMETIC_PRECEDENCE["/"].typescript,
      operands: [node.a, node.b],
      operator: " / ",
    });
  },
  false: "false",
  language: "typescript",
  not: "!",
  or: " || ",
  rem: (node, p, path) => {
    infix(p, path, {
      level: PRECEDENCE.rem.typescript,
      operands: [node.a, node.b],
      operator: " % ",
    });
  },
  true: "true",
};

/** What ends a statement that is a call. */
const END = ";";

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
    p.writer.write(";");
  },
  assign: (node, p, path) => {
    p.writer.write(`${p.name(node.name)} = `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
    p.writer.write(";");
  },
  break: (_node, p) => {
    p.writer.write("break;");
  },
  bump: (node, p, path) => {
    p.writer.write(`${p.name(node.name)} += `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
    p.writer.write(";");
  },
  change: (node, p, path) => {
    const w = p.writer;
    const ref = p.fieldRef(p.requireKind(node.mote), node.field);
    const value = (): void => {
      p.expression(node.value, [...path, "value"], rightOperand(LEVELS.additive));
    };
    if (mayDraw(node.mote)) {
      const target = p.temporary("target");
      w.write(`const ${target} = `);
      p.expression(node.mote, [...path, "mote"], ANYWHERE);
      w.write(";");
      w.newline();
      w.write(`${target}.set(${ref}, ${target}.${node.field} + `);
      value();
      w.write(");");

      return;
    }
    p.base(node.mote, [...path, "mote"]);
    w.write(`.set(${ref}, `);
    w.muted(() => {
      p.base(node.mote, [...path, "mote"]);
    });
    w.write(`.${node.field} + `);
    value();
    w.write(");");
  },
  comment: (node, p) => {
    p.writer.write(p.writer.commentText(node.text));
  },
  continue: (_node, p) => {
    p.writer.write("continue;");
  },
  die: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(".die();");
  },
  clearDrawing: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("clearDrawing")}();`);
  },
  penColour: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("setPenColour")}(`);
    p.expression(node.colour, [...path, "colour"], ANYWHERE);
    p.writer.write(");");
  },
  penDown: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("penDown")}();`);
  },
  penUp: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("penUp")}();`);
  },
  penWidth: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.${p.member("setPenWidth")}(`);
    p.expression(node.width, [...path, "width"], ANYWHERE);
    p.writer.write(");");
  },
  emit: (node, p, path) => {
    const w = p.writer;
    w.write(`${p.api("emit")}({ `);
    separated(
      p,
      EMISSION.map((key) => () => {
        w.write(`${key}: `);
        p.expression(node[key], [...path, key], ANYWHERE);
      }),
    );
    w.write(" });");
  },
  each: (node, p, path) => {
    const w = p.writer;
    w.write(`for (const ${p.name(node.var)} of `);
    p.expression(node.list, [...path, "list"], ANYWHERE);
    w.write(") {");
    w.newline();
    w.indent();
    p.scoped(() => {
      p.bind(node.var, p.moteKind(node.list));
      p.statements(node.body, [...path, "body"]);
    });
    w.dedent();
    w.write("}");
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
      w.write(index === 0 ? "if (" : "} else if (");
      p.expression(clause.when, [...at, "when"], ANYWHERE);
      w.write(") {");
      w.newline();
      w.indent();
      p.statements(clause.body, [...at, "body"]);
      w.dedent();
    });
    if (node.otherwise.length > 0) {
      w.write("} else {");
      w.newline();
      w.indent();
      p.statements(node.otherwise, [...path, "otherwise"]);
      w.dedent();
    }
    w.write("}");
  },
  invoke: (node, p, path) => {
    p.writer.write(`${p.name(node.name)}(`);
    separated(
      p,
      node.args.map((arg, index) => argument(p, arg, [...path, "args", index])),
    );
    p.writer.write(");");
  },
  let: (node, p, path) => {
    const type = isEmptyList(node.value) ? `: ${EMPTY_LIST_TYPE.typescript}` : "";
    p.writer.write(`let ${p.name(node.name)}${type} = `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
    p.writer.write(";");
    p.bind(node.name, p.moteKind(node.value));
  },
  move: (node, p, path) => {
    p.writer.write(`me.${p.member("moveTo")}(`);
    p.expression(node.to, [...path, "to"], ANYWHERE);
    p.writer.write(");");
  },
  repeat: (node, p, path) => {
    const w = p.writer;
    w.write(`for (const ${p.name(node.var)} of `);
    callApi(p, "range", [argument(p, node.count, [...path, "count"])]);
    w.write(") {");
    w.newline();
    w.indent();
    p.scoped(() => {
      p.bind(node.var, undefined);
      p.statements(node.body, [...path, "body"]);
    });
    w.dedent();
    w.write("}");
  },
  repeatUntil: (node, p, path) => {
    const w = p.writer;
    w.write(
      `for (const ${p.name(node.var)} of ${p.api("attempts")}(${declarationNumber(node.limit)}, () => `,
    );
    p.expression(node.until, [...path, "until"], ANYWHERE);
    w.write(")) {");
    w.newline();
    w.indent();
    p.scoped(() => {
      p.bind(node.var, undefined);
      p.statements(node.body, [...path, "body"]);
    });
    w.dedent();
    w.write("}");
  },
  set: (node, p, path) => {
    p.base(node.mote, [...path, "mote"]);
    p.writer.write(`.set(${p.fieldRef(p.requireKind(node.mote), node.field)}, `);
    p.expression(node.value, [...path, "value"], ANYWHERE);
    p.writer.write(");");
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
    p.writer.write(";");
  },
  spawn: (node, p, path) => {
    const w = p.writer;
    w.write(`${p.api("spawn")}(${p.name(node.kind)}, {`);
    if (node.fields.length > 0) {
      w.write(" ");
      separated(
        p,
        node.fields.map((entry, index) => () => {
          w.write(`${entry.field}: `);
          p.expression(entry.value, [...path, "fields", index, "value"], ANYWHERE);
        }),
      );
      w.write(" ");
    }
    w.write("}, ");
    p.expression(node.at, [...path, "at"], ANYWHERE);
    w.write(");");
  },
  stop: (_node, p) => {
    p.writer.write("return;");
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
    p.writer.write(";");
  },
};

/** How the document prints as TypeScript. */
export const TYPESCRIPT: Dialect = {
  comment: "//",
  declarations: typescriptDeclarations,
  expressions: expressionTable(SYNTAX),
  gap: " ",
  footer: (model) => `export const build = ${model}.build;`,
  imports: (names, specifier) => {
    const line = `import { ${names.join(", ")} } from ${stringLiteral(specifier)};`;

    return line.length <= MAX_LINE
      ? [line]
      : ["import {", ...names.map((name) => `  ${name},`), `} from ${stringLiteral(specifier)};`];
  },
  indent: "  ",
  module: "@mearman/motes-wasm/model",
  language: "typescript",
  statements: STATEMENTS,
};
