import { declarationNumber, hexSalt } from "./print-literals.ts";
import { ANYWHERE } from "./print-precedence.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { Printer } from "./print-context.ts";
import type {
  AgentLayer,
  Constant,
  ContinuousSpace,
  Field,
  HexSpace,
  Lattice,
  Layer,
  Parameter,
  Projection,
  RingSystemSpace,
  SmallWorldSpace,
  SphereSpace,
  TopopolisSpace,
} from "./schema.ts";
import type { Expression } from "./schema-nodes.ts";

/** The two ends of a range, each written as a size is. */
type Bounds = Exclude<Layer["range"], "auto">;

/** A value in a declaration, which each language writes in its own syntax. */
export type Value =
  | { readonly items: readonly Value[]; readonly t: "list" }
  | { readonly bounds: Bounds; readonly path: DocumentPath; readonly t: "range" }
  | { readonly name: string; readonly t: "name" }
  | { readonly t: "number"; readonly value: number }
  | { readonly t: "text"; readonly value: string };

/** The options of a declaration in the order they print, by their TypeScript names. */
export type Options = readonly (readonly [string, Value])[];

const number = (value: number): Value => ({ t: "number", value });
const text = (value: string): Value => ({ t: "text", value });
const range = (bounds: Layer["range"], path: DocumentPath): Value | undefined =>
  bounds === "auto" ? undefined : { bounds, path, t: "range" };
const choiceValue = (value: number | string): Value =>
  typeof value === "number" ? number(value) : text(value);

/**
 * Drops the options that are absent.
 * @param entries - Options, each with a value or none.
 * @returns The options that have one.
 */
function present(entries: readonly (readonly [string, Value | undefined])[]): Options {
  return entries.flatMap(([key, value]) => (value === undefined ? [] : [[key, value] as const]));
}

/**
 * The API method that declares a parameter, and its options.
 * @param parameter - The parameter.
 * @returns The method's name and the options after the parameter's name.
 */
export function parameterCall(parameter: Parameter): { method: string; options: Options } {
  if (parameter.t === "choice") {
    return {
      method: "choice",
      options: [
        ["initial", choiceValue(parameter.def)],
        ["choices", { items: parameter.choices.map(choiceValue), t: "list" }],
      ],
    };
  }
  const bounds: Options = [
    ["initial", number(parameter.def)],
    ["min", number(parameter.min)],
    ["max", number(parameter.max)],
  ];
  const unit = parameter.unit === undefined ? undefined : text(parameter.unit);
  if (parameter.t === "int") {
    return { method: "integer", options: present([...bounds, ["unit", unit]]) };
  }

  return {
    method: "real",
    options: present([
      ...bounds,
      ["scale", parameter.scale === undefined ? undefined : text(parameter.scale)],
      ["unit", unit],
    ]),
  };
}

/**
 * The constructor of a field, and its arguments.
 * @param field - The field.
 * @returns The API function and its numbers.
 */
export function fieldCall(field: Exclude<Field, { readonly t: "generated" }>): {
  args: readonly number[];
  fn: string;
} {
  return field.t === "conserved"
    ? { args: [field.init, field.exp], fn: "conserved" }
    : { args: [field.init], fn: field.t };
}

/**
 * The options of an agent layer.
 * @param layer - The layer.
 * @param path - Its path.
 * @returns The options in the order they print.
 */
export function agentLayerOptions(layer: AgentLayer, path: DocumentPath): Options {
  const { colour } = layer;
  const colouring: Options =
    colour.by === "class"
      ? [["class", number(colour.class)]]
      : present([
          ["colourBy", text(colour.field)],
          ["palette", text(colour.palette)],
          ["colourRange", range(colour.range, [...path, "colour", "range"])],
        ]);

  return [
    ...colouring,
    ...present([
      ["sizeBy", layer.size === undefined ? undefined : text(layer.size.field)],
      [
        "sizeRange",
        layer.size === undefined ? undefined : range(layer.size.range, [...path, "size", "range"]),
      ],
      [
        "heading",
        layer.heading === undefined ? undefined : { items: layer.heading.map(text), t: "list" },
      ],
    ]),
  ];
}

/**
 * The members of a projection, each as the text of its value.
 * @param p - The printer.
 * @param projection - The projection.
 * @param brackets - How a pair prints: `[a, b]` in TypeScript, `(a, b)` in Python.
 * @returns The members in the order they print, by their names, which both languages share.
 */
export function projectionMembers(
  p: Printer,
  projection: Projection,
  brackets: readonly [string, string],
): readonly (readonly [string, string])[] {
  const name = (id: string | undefined): string | undefined =>
    id === undefined ? undefined : p.name(id);
  const field = (ref: Projection["alert"]): string | undefined =>
    ref === undefined ? undefined : p.fieldRef(ref.kind, ref.field);
  const elsewhere = projection.elsewhere?.map(
    (entry) =>
      `${brackets[0]}${p.fieldRef(entry.field.kind, entry.field.field)}, ${p.name(entry.reporter)}${brackets[1]}`,
  );
  const members: readonly (readonly [string, string | undefined])[] = [
    ["ring", p.name(projection.ring)],
    ["window", name(projection.window)],
    ["segment", name(projection.segment)],
    ["focus", name(projection.focus)],
    ["temperature", field(projection.temperature)],
    ["alert", field(projection.alert)],
    ["population", field(projection.population)],
    ["day", name(projection.day)],
    ["climate", name(projection.climate)],
    ["template", name(projection.template)],
    ["elsewhere", elsewhere === undefined ? undefined : `[${elsewhere.join(", ")}]`],
  ];

  return members.flatMap(([key, printed]) =>
    printed === undefined ? [] : [[key, printed] as const],
  );
}

/**
 * Writes a value as the text both languages share where they agree.
 * @param p - The printer.
 * @param value - The value.
 * @param brackets - How a range prints: `[a, b]` in TypeScript, `(a, b)` in Python.
 */
export function writeValue(p: Printer, value: Value, brackets: readonly [string, string]): void {
  const w = p.writer;
  if (value.t === "list") {
    w.write("[");
    value.items.forEach((item, index) => {
      if (index > 0) {
        w.write(", ");
      }
      writeValue(p, item, brackets);
    });
    w.write("]");
  } else if (value.t === "range") {
    writeRange(p, value.bounds, value.path, brackets);
  } else if (value.t === "name") {
    w.write(p.name(value.name));
  } else {
    w.write(value.t === "number" ? declarationNumber(value.value) : p.string(value.value));
  }
}

/**
 * Writes the range of a layer in brackets, each end as a size is written.
 * @param p - The printer.
 * @param bounds - The two ends.
 * @param path - The range's path.
 * @param brackets - The language's brackets: `[a, b]` in TypeScript, `(a, b)` in Python.
 */
export function writeRange(
  p: Printer,
  bounds: Bounds,
  path: DocumentPath,
  brackets: readonly [string, string],
): void {
  const head = p.language === "python" ? "lambda: " : "() => ";
  p.writer.write(brackets[0]);
  writeSize(p, bounds[0], [...path, 0], head);
  p.writer.write(", ");
  writeSize(p, bounds[1], [...path, 1], head);
  p.writer.write(brackets[1]);
}

/**
 * Writes the size of an axis: a number, a parameter or a constant as itself, and any other expression as a function of no arguments that the model API calls when a world is built.
 * @param p - The printer.
 * @param size - The size.
 * @param path - Its path.
 * @param head - What starts a function of no arguments in the language: `() => ` or `lambda: `.
 */
export function writeSize(p: Printer, size: Expression, path: DocumentPath, head: string): void {
  if (typeof size === "number") {
    p.writer.node(path, () => {
      p.writer.write(declarationNumber(size));
    });
  } else if (size.k === "param" || size.k === "const") {
    const { name } = size;
    p.writer.node(path, () => {
      p.writer.write(p.name(name));
    });
  } else {
    p.writer.write(head);
    p.expression(size, path, ANYWHERE);
  }
}

/**
 * Writes the call that declares a constant, its value as a size is written.
 * @param p - The printer.
 * @param constant - The constant.
 * @param path - Its path.
 */
export function writeConstant(p: Printer, constant: Constant, path: DocumentPath): void {
  p.writer.write(`${p.modelVariable}.constant(${p.string(constant.id)}, `);
  writeSize(p, constant.e, [...path, "e"], p.language === "python" ? "lambda: " : "() => ");
  p.writer.write(")");
}

/**
 * Writes what opens a space declaration: `torus(` or `bounded(` for a fixed edge, and for an edge chosen by a parameter `space(` followed by a function of no arguments that gives true for a torus.
 * @param p - The printer.
 * @param edge - The space's edge.
 * @param path - The space's path.
 * @param head - What starts a function of no arguments in the language: `() => ` or `lambda: `.
 */
export function writeEdge(
  p: Printer,
  edge: Lattice["edge"],
  path: DocumentPath,
  head: string,
): void {
  if (typeof edge === "string") {
    p.writer.write(`${p.receiver}.${edge}(`);

    return;
  }
  p.writer.write(`${p.receiver}.space(${head}`);
  p.expression(edge, [...path, "edge"], ANYWHERE);
  p.writer.write(", ");
}

/**
 * Writes a geodesic sphere space: the frequency as a size is.
 * @param p - The printer.
 * @param space - The space.
 * @param path - Its path.
 */
export function writeSphere(p: Printer, space: SphereSpace, path: DocumentPath): void {
  const python = p.language === "python";
  p.writer.write(`${p.receiver}.sphere(`);
  writeSize(p, space.frequency, [...path, "frequency"], python ? "lambda: " : "() => ");
}

/**
 * Writes a continuous space: the dimensions, extent and bin as sizes are, then nothing for wrapped axes, false (`wrapped=False` in Python) for open ones, or the test of the choice parameter that chooses, as a function of no arguments.
 * @param p - The printer.
 * @param space - The space.
 * @param path - Its path.
 */
export function writeContinuous(p: Printer, space: ContinuousSpace, path: DocumentPath): void {
  const python = p.language === "python";
  const head = python ? "lambda: " : "() => ";
  p.writer.write(`${p.receiver}.continuous(`);
  (["dimensions", "extent", "bin"] as const).forEach((member, index) => {
    if (index > 0) {
      p.writer.write(", ");
    }
    writeSize(p, space[member], [...path, member], head);
  });
  writeWrapped(p, space.edge, [...path, "edge"]);
}

/**
 * Writes the edge of a space whose axes all wrap or none does, after its sizes: nothing for wrapped axes, false (`wrapped=False` in Python) for open ones, or the test of the choice parameter that chooses, as a function of no arguments.
 * @param p - The printer.
 * @param edge - The edge.
 * @param path - Its path.
 */
function writeWrapped(p: Printer, edge: ContinuousSpace["edge"], path: DocumentPath): void {
  const python = p.language === "python";
  if (edge === "torus") {
    return;
  }
  p.writer.write(python ? ", wrapped=" : ", ");
  if (edge === "bounded") {
    p.writer.write(python ? "False" : "false");

    return;
  }
  p.writer.write(python ? "lambda: " : "() => ");
  p.expression(edge, path, ANYWHERE);
}

/**
 * Writes a hexagonal lattice space: the columns and rows as sizes are, then its edge as a continuous space's is.
 * @param p - The printer.
 * @param space - The space.
 * @param path - Its path.
 */
export function writeHex(p: Printer, space: HexSpace, path: DocumentPath): void {
  const head = p.language === "python" ? "lambda: " : "() => ";
  p.writer.write(`${p.receiver}.hex(`);
  writeSize(p, space.columns, [...path, "columns"], head);
  p.writer.write(", ");
  writeSize(p, space.rows, [...path, "rows"], head);
  writeWrapped(p, space.edge, [...path, "edge"]);
}

/**
 * Writes a small-world network space: the nodes, the reach and the rewiring as sizes are, as functions of no arguments in the language, and the salt in hexadecimal, as the setup's is.
 * @param p - The printer.
 * @param space - The space.
 * @param path - Its path.
 */
export function writeNetwork(p: Printer, space: SmallWorldSpace, path: DocumentPath): void {
  const w = p.writer;
  const python = p.language === "python";
  const method = python ? "small_world" : "smallWorld";
  const head = python ? "lambda: " : "() => ";
  w.write(`${p.receiver}.${method}(`);
  writeSize(p, space.nodes, [...path, "nodes"], head);
  w.write(", ");
  writeSize(p, space.reach, [...path, "reach"], head);
  w.write(", ");
  writeSize(p, space.rewiring, [...path, "rewiring"], head);
  w.write(`, ${hexSalt(space.salt)}`);
}

/**
 * Writes a topopolis space: the segments, axial, circumferential and radial cells as sizes are, as functions of no arguments in the language.
 * @param p - The printer.
 * @param space - The space.
 * @param path - Its path.
 */
export function writeTopopolis(p: Printer, space: TopopolisSpace, path: DocumentPath): void {
  const head = p.language === "python" ? "lambda: " : "() => ";
  p.writer.write(`${p.receiver}.topopolis(`);
  (["segments", "axial", "circ", "shells"] as const).forEach((axis, index) => {
    if (index > 0) {
      p.writer.write(", ");
    }
    writeSize(p, space[axis], [...path, axis], head);
  });
}

/**
 * The bodies of a ring system as a list literal of records: an object per body in TypeScript, a dictionary per body in Python.
 * @param p - The printer.
 * @param space - The space.
 * @returns The literal.
 */
export function bodiesLiteral(p: Printer, space: RingSystemSpace): string {
  const python = p.language === "python";
  const key = (name: string): string => (python ? p.string(name) : name);
  const [open, close] = python ? ["{", "}"] : ["{ ", " }"];
  const bodies = space.bodies.map(
    (body) =>
      `${open}${key("name")}: ${p.string(body.name)}, ${key("kind")}: ${p.string(body.kind)}, ${key("au")}: ${declarationNumber(body.au)}, ${key("angle")}: ${declarationNumber(body.angle)}, ${key("speed")}: ${declarationNumber(body.speed)}${close}`,
  );

  return `[${bodies.join(", ")}]`;
}
