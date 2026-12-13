import { optionName } from "./print-api.ts";
import {
  agentLayerOptions,
  fieldCall,
  layerRange,
  parameterCall,
  renderValue,
} from "./print-declarations.ts";
import { declarationNumber, hexSalt } from "./print-literals.ts";
import { ANYWHERE } from "./print-precedence.ts";
import type { DeclarationTable, Printer } from "./print-context.ts";
import type { Options, Value } from "./print-declarations.ts";
import type { Field } from "./schema.ts";

const RANGE = ["[", "]"] as const;

const value = (p: Printer, entry: Value): string => renderValue(p, entry, RANGE);

/** An options object: `{ initial: 1, max: 2 }`, or `{}` when there are none. */
function options(p: Printer, entries: Options): string {
  if (entries.length === 0) {
    return "{}";
  }

  return `{ ${entries.map(([key, entry]) => `${optionName(key, "typescript")}: ${value(p, entry)}`).join(", ")} }`;
}

function fieldText(p: Printer, field: Field): string {
  const { args, fn } = fieldCall(field);

  return `${field.id}: ${p.api(fn)}(${args.map(declarationNumber).join(", ")})`;
}

/** The declarations of the document as TypeScript. */
export const typescriptDeclarations: DeclarationTable = {
  agentLayer: (node, p) => {
    p.writer.write(
      `${p.modelVariable}.${p.member("agentLayer")}(${p.name(node.kind)}, ${p.string(node.label)}, ${options(p, agentLayerOptions(node))});`,
    );
  },
  field: (node, p) => {
    p.writer.write(fieldText(p, node));
  },
  kind: (node, p, path) => {
    const w = p.writer;
    const head = `const ${p.name(node.id)} = ${p.modelVariable}.${node.patch ? "patches" : "agents"}(${p.string(node.id)}, {`;
    if (node.fields.every((field) => field.trivia === undefined)) {
      w.write(head);
      if (node.fields.length > 0) {
        w.write(" ");
      }
      node.fields.forEach((field, index) => {
        if (index > 0) {
          w.write(", ");
        }
        w.node([...path, "fields", index], () => {
          w.write(fieldText(p, field));
        });
      });
      w.write(node.fields.length > 0 ? " });" : "});");

      return;
    }
    w.write(head);
    w.newline();
    w.indent();
    node.fields.forEach((field, index) => {
      p.trivia(field.trivia, [...path, "fields", index], () => {
        w.write(`${fieldText(p, field)},`);
      });
    });
    w.dedent();
    w.write("});");
  },
  layer: (node, p) => {
    const bounds = layerRange(node);
    p.writer.write(
      `${p.modelVariable}.layer(${p.fieldRef(node.kind, node.field)}, ${p.string(node.label)}, ${p.string(node.palette)}${bounds === undefined ? "" : `, ${value(p, bounds)}`});`,
    );
  },
  metric: (node, p, path) => {
    const w = p.writer;
    w.write(`${p.modelVariable}.metric(${p.string(node.id)}, () => `);
    p.expression(node.e, [...path, "e"], ANYWHERE);
    w.write(");");
  },
  model: (node, p) => {
    if (node.title !== undefined) {
      p.writer.commentLine(node.title, ["title"]);
    }
    p.writer.write(`const ${p.modelVariable} = ${p.api("model")}(${p.string(node.name)});`);
  },
  parameter: (node, p) => {
    const { method, options: entries } = parameterCall(node);
    p.writer.write(
      `const ${p.name(node.id)} = ${p.modelVariable}.${method}(${p.string(node.id)}, ${options(p, entries)});`,
    );
  },
  rule: (node, p, path) => {
    const w = p.writer;
    w.node([...path, "name"], () => {
      w.write(
        `${p.modelVariable}.rule(${p.string(node.name)}, ${p.name(node.on)}, ${p.string(node.mode === "sync" ? "synchronous" : "sequential")}, (me) => {`,
      );
    });
    w.newline();
    w.indent();
    p.visiting(node.on, () => {
      p.statements(node.body, [...path, "body"]);
    });
    w.dedent();
    w.write("});");
  },
  setup: (node, p, path) => {
    const w = p.writer;
    w.write(`${p.modelVariable}.setup(${hexSalt(node.salt)}, () => {`);
    w.newline();
    w.indent();
    p.statements(node.body, [...path, "body"]);
    w.dedent();
    w.write("});");
  },
  space: (node, p, path) => {
    const w = p.writer;
    w.write(`${p.modelVariable}.${node.edge}([`);
    node.sizes.forEach((size, index) => {
      if (index > 0) {
        w.write(", ");
      }
      w.node([...path, "sizes", index], () => {
        w.write(typeof size === "number" ? declarationNumber(size) : p.name(size.name));
      });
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
    w.write(");");
  },
};
