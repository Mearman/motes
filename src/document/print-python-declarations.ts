import { optionName } from "./print-api.ts";
import {
  agentLayerOptions,
  fieldCall,
  parameterCall,
  renderValue,
  writeEdge,
  writeNetwork,
  writeSphere,
  writeSize,
} from "./print-declarations.ts";
import { isSmallWorld, isSphere } from "./schema.ts";
import { declarationNumber, hexSalt } from "./print-literals.ts";
import { ANYWHERE } from "./print-precedence.ts";
import { suite } from "./print-python-suite.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { DeclarationTable, Printer } from "./print-context.ts";
import type { Options, Value } from "./print-declarations.ts";
import type { Field, RoutineParameter } from "./schema.ts";

const RANGE = ["(", ")"] as const;

const value = (p: Printer, entry: Value): string => renderValue(p, entry, RANGE);

/** Keyword arguments: `, initial=1, maximum=2`, empty when there are none. */
function keywords(p: Printer, entries: Options): string {
  return entries
    .map(([key, entry]) => `, ${optionName(key, "python")}=${value(p, entry)}`)
    .join("");
}

/** Writes a field's keyword argument: a generated field's value is the lambda of the patch it computes in. */
function writeField(p: Printer, field: Field, kind: string, path: DocumentPath): void {
  if (field.t === "generated") {
    p.writer.write(
      `${field.id}=${p.api("generated")}(${declarationNumber(field.chunk)}, lambda me: `,
    );
    p.visiting(kind, () => {
      p.expression(field.e, [...path, "e"], ANYWHERE);
    });
    p.writer.write(")");

    return;
  }
  const { args, fn } = fieldCall(field);
  p.writer.write(`${field.id}=${p.api(fn)}(${args.map(declarationNumber).join(", ")})`);
}

/** A routine parameter's type as Python writes it: a mote is annotated with its kind, the variable the program binds it to. */
function typeText(p: Printer, param: RoutineParameter): string {
  if (param.t === "mote") {
    return p.name(param.kind);
  }

  return param.t === "number" ? "float" : "list[float]";
}

/** The declarations of the document as Python. */
export const pythonDeclarations: DeclarationTable = {
  agentLayer: (node, p) => {
    p.writer.write(
      `${p.modelVariable}.${p.member("agentLayer")}(${p.name(node.kind)}, ${p.string(node.label)}${keywords(p, agentLayerOptions(node))})`,
    );
  },
  field: (node, p) => {
    writeField(p, node, "", []);
  },
  kind: (node, p, path) => {
    const w = p.writer;
    const method = node.patch ? "patches" : "agents";
    const open = `${p.name(node.id)} = ${p.modelVariable}.${method}(`;
    const head = `${open}${p.string(node.id)}`;
    if (node.fields.every((field) => field.trivia === undefined)) {
      w.write(head);
      node.fields.forEach((field, index) => {
        w.write(", ");
        w.node([...path, "fields", index], () => {
          writeField(p, field, node.id, [...path, "fields", index]);
        });
      });
      w.write(")");

      return;
    }
    w.write(open);
    w.newline();
    w.indent();
    w.write(`${p.string(node.id)},`);
    w.newline();
    node.fields.forEach((field, index) => {
      p.trivia(field.trivia, [...path, "fields", index], () => {
        writeField(p, field, node.id, [...path, "fields", index]);
        w.write(",");
      });
    });
    w.dedent();
    w.write(")");
  },
  layer: (node, p, path) => {
    const w = p.writer;
    w.write(
      `${p.modelVariable}.layer(${p.fieldRef(node.kind, node.field)}, ${p.string(node.label)}, ${p.string(node.palette)}`,
    );
    if (node.range !== "auto") {
      w.write(", (");
      writeSize(p, node.range[0], [...path, "range", 0], "lambda: ");
      w.write(", ");
      writeSize(p, node.range[1], [...path, "range", 1], "lambda: ");
      w.write(")");
    }
    w.write(")");
  },
  metric: (node, p, path) => {
    const w = p.writer;
    if (node.body.length === 0) {
      w.write(`${p.modelVariable}.metric(${p.string(node.id)}, lambda: `);
      p.expression(node.e, [...path, "e"], ANYWHERE);
      w.write(")");

      return;
    }
    w.write(`@${p.modelVariable}.metric(${p.string(node.id)})`);
    w.newline();
    w.write(`def ${p.functions.get(`metric:${node.id}`) ?? ""}():`);
    w.newline();
    w.indent();
    p.scoped(() => {
      p.statements(node.body, [...path, "body"]);
      w.write("return ");
      p.expression(node.e, [...path, "e"], ANYWHERE);
    });
    w.dedent();
  },
  model: (node, p) => {
    if (node.title !== undefined) {
      p.writer.commentLine(node.title, ["title"]);
    }
    p.writer.write(`${p.modelVariable} = ${p.api("model")}(${p.string(node.name)})`);
  },
  parameter: (node, p) => {
    const { method, options } = parameterCall(node);
    p.writer.write(
      `${p.name(node.id)} = ${p.modelVariable}.${method}(${p.string(node.id)}${keywords(p, options)})`,
    );
  },
  routine: (node, p, path) => {
    const w = p.writer;
    const params = node.params.map((param) => `${p.name(param.name)}: ${typeText(p, param)}`);
    const result = node.t === "procedure" ? "None" : node.gives === "number" ? "float" : "bool";
    w.write(`def ${p.name(node.id)}(${params.join(", ")}) -> ${result}:`);
    w.newline();
    w.indent();
    p.scoped(() => {
      for (const param of node.params) {
        p.bind(param.name, param.t === "mote" ? param.kind : undefined);
      }
      if (node.body.length === 0 && node.t === "procedure") {
        w.write("pass");

        return;
      }
      p.statements(node.body, [...path, "body"]);
      if (node.t === "reporter") {
        w.write("return ");
        p.expression(node.e, [...path, "e"], ANYWHERE);
      } else {
        w.unbreak();
      }
    });
    w.dedent();
  },
  rule: (node, p, path) => {
    const w = p.writer;
    const period = node.every === undefined ? "" : `, period=${declarationNumber(node.every)}`;
    w.node([...path, "name"], () => {
      w.write(
        `@${p.modelVariable}.rule(${p.string(node.name)}, ${p.name(node.on)}, ${p.string(node.mode === "sync" ? "synchronous" : "sequential")}${period})`,
      );
    });
    w.newline();
    w.write(`def ${p.functions.get(`rule:${node.name}`) ?? ""}(me)`);
    p.visiting(node.on, () => {
      suite(p, node.body, [...path, "body"]);
    });
  },
  setup: (node, p, path) => {
    const w = p.writer;
    w.write(`@${p.modelVariable}.setup(${hexSalt(node.salt)})`);
    w.newline();
    w.write(`def ${p.functions.get("setup") ?? ""}()`);
    suite(p, node.body, [...path, "body"]);
  },
  space: (node, p, path) => {
    const w = p.writer;
    if (isSmallWorld(node)) {
      writeNetwork(p, node, path);
      w.write(")");

      return;
    }
    if (isSphere(node)) {
      writeSphere(p, node, path);
      w.write(")");

      return;
    }
    writeEdge(p, node.edge, path, "lambda: ");
    w.write("[");
    node.sizes.forEach((size, index) => {
      if (index > 0) {
        w.write(", ");
      }
      writeSize(p, size, [...path, "sizes", index], "lambda: ");
    });
    w.write("], ");
    if (typeof node.nbr === "string") {
      w.write(p.string(node.nbr));
    } else {
      const { nbr } = node;
      w.node([...path, "nbr"], () => {
        w.write(p.name(nbr.name));
      });
    }
    w.write(")");
  },
};
