import { SCALARS } from "./routine-annotations.ts";
import { optionName } from "./print-api.ts";
import {
  agentLayerOptions,
  bodiesLiteral,
  fieldCall,
  parameterCall,
  projectionMembers,
  renderValue,
  writeConstant,
  writeContinuous,
  writeEdge,
  writeHex,
  writeNetwork,
  writeSphere,
  writeSize,
  writeTopopolis,
} from "./print-declarations.ts";
import {
  isContinuous,
  isHex,
  isRingSystem,
  isSmallWorld,
  isSphere,
  isTopopolis,
} from "./schema.ts";
import { declarationNumber, hexSalt } from "./print-literals.ts";
import { ANYWHERE } from "./print-precedence.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { DeclarationTable, Printer } from "./print-context.ts";
import type { Options, Value } from "./print-declarations.ts";
import type { Field, RoutineParameter, RoutineResult } from "./schema.ts";

const RANGE = ["[", "]"] as const;

const value = (p: Printer, entry: Value): string => renderValue(p, entry, RANGE);

/** An options object: `{ initial: 1, max: 2 }`, or `{}` when there are none. */
function options(p: Printer, entries: Options): string {
  if (entries.length === 0) {
    return "{}";
  }

  return `{ ${entries.map(([key, entry]) => `${optionName(key, "typescript")}: ${value(p, entry)}`).join(", ")} }`;
}

/** Writes a field's constructor with its name: a generated field's value is the arrow function of the patch it computes in. */
function writeField(p: Printer, field: Field, kind: string, path: DocumentPath): void {
  if (field.t === "generated") {
    p.writer.write(
      `${field.id}: ${p.api("generated")}(${declarationNumber(field.chunk)}, (me) => `,
    );
    p.visiting(kind, () => {
      p.expression(field.e, [...path, "e"], ANYWHERE);
    });
    p.writer.write(field.exp === undefined ? ")" : `, ${declarationNumber(field.exp)})`);

    return;
  }
  const { args, fn } = fieldCall(field);
  p.writer.write(`${field.id}: ${p.api(fn)}(${args.map(declarationNumber).join(", ")})`);
}

/** The type of a routine's parameter or of what a reporter gives as TypeScript writes it: a mote is what its kind's `at` gives and a list of motes what its `all` does, since the kind is a value and not a type. */
function typeText(p: Printer, declared: RoutineParameter | RoutineResult): string {
  if (typeof declared === "object" && "kind" in declared) {
    return `ReturnType<typeof ${p.name(declared.kind)}.${declared.t === "mote" ? "at" : "all"}>`;
  }

  return SCALARS.typescript[typeof declared === "string" ? declared : declared.t];
}

/** The declarations of the document as TypeScript. */
export const typescriptDeclarations: DeclarationTable = {
  coupling: (node, p, path) => {
    const w = p.writer;
    const ledgers = node.ledgers
      .map(
        (ledger) =>
          `[${p.fieldRef(ledger.from.kind, ledger.from.field)}, ${p.fieldRef(ledger.to.kind, ledger.to.field)}]`,
      )
      .join(", ");
    w.write(
      `${p.modelVariable}.coupling(${p.string(node.name)}, { parent: ${p.name(node.parent)}, child: ${p.name(node.child)}, period: ${declarationNumber(node.every)}, ledgers: [${ledgers}] });`,
    );
    for (const hook of ["down", "up"] as const) {
      if (node[hook].length > 0) {
        w.newline();
        w.write(`${p.modelVariable}.${hook}(${p.string(node.name)}, () => {`);
        w.newline();
        w.indent();
        p.statements(node[hook], [...path, hook]);
        w.dedent();
        w.write("});");
      }
    }
  },
  agentLayer: (node, p) => {
    p.writer.write(
      `${p.modelVariable}.${p.member("agentLayer")}(${p.name(node.kind)}, ${p.string(node.label)}, ${options(p, agentLayerOptions(node))});`,
    );
  },
  constant: (node, p, path) => {
    p.writer.write(`const ${p.name(node.id)} = `);
    writeConstant(p, node, path);
    p.writer.write(";");
  },
  field: (node, p) => {
    writeField(p, node, "", []);
  },
  kind: (node, p, path) => {
    const w = p.writer;
    const head = `const ${p.name(node.id)} = ${p.receiver}.${node.patch ? "patches" : "agents"}(${p.string(node.id)}, {`;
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
          writeField(p, field, node.id, [...path, "fields", index]);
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
        writeField(p, field, node.id, [...path, "fields", index]);
        w.write(",");
      });
    });
    w.dedent();
    w.write("});");
  },
  layer: (node, p, path) => {
    const w = p.writer;
    w.write(
      `${p.modelVariable}.layer(${p.fieldRef(node.kind, node.field)}, ${p.string(node.label)}, ${p.string(node.palette)}`,
    );
    if (node.range !== "auto") {
      w.write(", [");
      writeSize(p, node.range[0], [...path, "range", 0], "() => ");
      w.write(", ");
      writeSize(p, node.range[1], [...path, "range", 1], "() => ");
      w.write("]");
    }
    w.write(");");
  },
  metric: (node, p, path) => {
    const w = p.writer;
    if (node.body.length === 0) {
      w.write(`${p.modelVariable}.metric(${p.string(node.id)}, () => `);
      p.expression(node.e, [...path, "e"], ANYWHERE);
      w.write(");");

      return;
    }
    w.write(`${p.modelVariable}.metric(${p.string(node.id)}, () => {`);
    w.newline();
    w.indent();
    p.scoped(() => {
      p.statements(node.body, [...path, "body"]);
      w.write("return ");
      p.expression(node.e, [...path, "e"], ANYWHERE);
      w.write(";");
    });
    w.newline();
    w.dedent();
    w.write("});");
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
  projection: (node, p) => {
    const members = projectionMembers(p, node, RANGE).map(([key, text]) => `${key}: ${text}`);
    p.writer.write(`${p.modelVariable}.projection({ ${members.join(", ")} });`);
  },
  routine: (node, p, path) => {
    const w = p.writer;
    const params = node.params.map((param) => `${p.name(param.name)}: ${typeText(p, param)}`);
    const result = node.t === "procedure" ? SCALARS.typescript.procedure : typeText(p, node.gives);
    w.write(`function ${p.name(node.id)}(${params.join(", ")}): ${result} {`);
    w.newline();
    w.indent();
    p.scoped(() => {
      for (const param of node.params) {
        p.bind(param.name, "kind" in param ? param.kind : undefined);
      }
      p.statements(node.body, [...path, "body"]);
      if (node.t === "reporter") {
        w.write("return ");
        p.expression(node.e, [...path, "e"], ANYWHERE);
        w.write(";");
        w.newline();
      }
    });
    w.dedent();
    w.write("}");
  },
  tier: (node, p) => {
    p.writer.write(`const ${p.name(node.id)} = ${p.modelVariable}.tier(${p.string(node.id)});`);
  },
  rule: (node, p, path) => {
    const w = p.writer;
    const mode = p.string(node.mode === "sync" ? "synchronous" : "sequential");
    const period = node.every === undefined ? "" : `, period: ${declarationNumber(node.every)}`;
    const halo = node.halo === undefined ? "" : `, halo: ${declarationNumber(node.halo)}`;
    const schedule =
      node.every === undefined && node.halo === undefined
        ? mode
        : `{ mode: ${mode}${period}${halo} }`;
    w.node([...path, "name"], () => {
      w.write(
        `${p.receiver}.rule(${p.string(node.name)}, ${p.name(node.on)}, ${schedule}, (me) => {`,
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
    w.write(`${p.receiver}.setup(${hexSalt(node.salt)}, () => {`);
    w.newline();
    w.indent();
    p.statements(node.body, [...path, "body"]);
    w.dedent();
    w.write("});");
  },
  space: (node, p, path) => {
    const w = p.writer;
    if (isTopopolis(node)) {
      writeTopopolis(p, node, path);
      w.write(");");

      return;
    }
    if (isRingSystem(node)) {
      w.write(
        `${p.receiver}.${p.member("ringSystem")}({ star: ${p.string(node.star)}, bodies: ${bodiesLiteral(p, node)}, ring: ${p.name(node.ring)}, sectors: ${declarationNumber(node.sectors)}, spin: ${declarationNumber(node.spin)} });`,
      );

      return;
    }
    if (isSmallWorld(node)) {
      writeNetwork(p, node, path);
      w.write(");");

      return;
    }
    if (isContinuous(node)) {
      writeContinuous(p, node, path);
      w.write(");");

      return;
    }
    if (isSphere(node)) {
      writeSphere(p, node, path);
      w.write(");");

      return;
    }
    if (isHex(node)) {
      writeHex(p, node, path);
      w.write(");");

      return;
    }
    writeEdge(p, node.edge, path, "() => ");
    w.write("[");
    node.sizes.forEach((size, index) => {
      if (index > 0) {
        w.write(", ");
      }
      writeSize(p, size, [...path, "sizes", index], "() => ");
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
