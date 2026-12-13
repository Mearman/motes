import { DECLARATION_RECOGNISERS, MODEL_SECTION } from "./parse-declarations.ts";
import { unsupportedReason } from "./parse-expressions.ts";
import { Program, siteOf } from "./parse-site.ts";
import { triviaOf } from "./parse-trivia.ts";
import { API_MEMBER_NAMES, spell, unspell } from "./print-api.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Recogniser } from "./parse-declarations.ts";
import type { Site } from "./parse-site.ts";
import type { Stmt } from "./parse-syntax.ts";
import type { MotesDocument } from "./schema.ts";

const MODEL_PATH: DocumentPath = ["name"];

/** Whether the statement is the last line of a program: it exports the model's `build` (TypeScript) or binds it to `build` (Python). */
function isFooter(context: ParseContext, item: Stmt): boolean {
  if (context.language === "typescript") {
    return item.t === "export";
  }

  return item.t === "assignment" && item.target.t === "name" && item.target.name === "build";
}

function readImport(context: ParseContext, item: Stmt | undefined): void {
  if (item?.t === "unsupported" && item.construct.startsWith("an import")) {
    context.reject(
      item,
      item.construct,
      "import the model API's functions by name, without an alias or a star, as in " +
        (context.language === "python"
          ? "from motes.model import chance, model"
          : 'import { chance, model } from "@mearman/motes-wasm/model"'),
    );
  }
  if (item?.t !== "import") {
    context.reject(
      item ?? { from: 0, to: 0 },
      "a program that does not start with an import",
      `a program starts with one import of the model API's functions, ${context.language === "python" ? "from motes.model import ..." : 'import { ... } from "@mearman/motes-wasm/model"'}`,
    );
  }
  if (item.source === undefined) {
    context.reject(
      item,
      "an import of this form",
      "the model API is imported from a module named in quotes",
    );
  }
  for (const imported of item.names) {
    const typescript = unspell(imported.name, context.language);
    if (
      !API_MEMBER_NAMES.has(typescript) ||
      spell(typescript, context.language) !== imported.name
    ) {
      context.reject(
        imported,
        `the import of ${imported.name}`,
        `${imported.name} is not a function of the model API in ${context.language === "python" ? "Python" : "TypeScript"}; only the model API's own functions are imported`,
      );
    }
    context.imported.add(typescript);
  }
  context.span(item, []);
}

function readFooter(context: ParseContext, item: Stmt): void {
  const inner = item.t === "export" ? item.declaration : item;
  const [name, value] =
    inner.t === "declaration"
      ? [inner.name, inner.value]
      : inner.t === "assignment" && inner.target.t === "name"
        ? [inner.target.name, inner.value]
        : [undefined, undefined];
  const exported =
    value?.t === "member" &&
    value.object.t === "name" &&
    value.object.name === context.modelVariable &&
    value.property === "build";
  if (name !== "build" || !exported || (inner.t === "declaration" && inner.keyword !== "const")) {
    context.reject(
      item,
      "the last line of this form",
      `a program ends with ${context.language === "python" ? "build = " : "export const build = "}${context.modelVariable ?? "model"}.build`,
    );
  }
  context.span(item, []);
}

function readModel(context: ParseContext, item: Stmt, cursor: number): Model {
  const lead = context.layout.leading(cursor, item, "merged", false);
  const site = siteOf(context, item);
  if (
    site.callee.object !== undefined ||
    context.member(site.callee.method) !== "model" ||
    !context.imported.has("model")
  ) {
    return context.reject(
      item,
      "a program whose model is not declared first",
      `the model is declared first, with ${context.language === "python" ? "name = model" : "const name = model"}("id")`,
    );
  }
  const [id, ...rest] = site.args;
  if (id?.value.t === "unsupported") {
    return context.reject(id.value, id.value.construct, unsupportedReason(id.value.construct));
  }
  if (site.binds === undefined || id?.value.t !== "string" || rest.length > 0) {
    return context.reject(
      item,
      "a model declaration of this form",
      "the model is declared into a variable with its id in quotes",
    );
  }
  const [title, ...extra] = lead.above;
  if (extra.length > 0) {
    return context.reject(
      extra[0] ?? item,
      "more than one comment above the model",
      "the one comment above the model is its title; join the lines into one",
    );
  }
  context.declareModel(site.binds.name);
  if (title !== undefined) {
    context.span(title, ["title"]);
  }
  context.span({ from: title?.from ?? item.from, to: item.to }, MODEL_PATH);

  return { end: item.to, name: id.value.value, title: title?.text };
}

/** The model declaration of a program: where it ends, its id and the comment above it. */
interface Model {
  readonly end: number;
  readonly name: string;
  readonly title: string | undefined;
}

/** The order the declarations of a program come in: the section of the last one read, and a name for it in a message. */
interface Placed {
  readonly section: number;
  readonly what: string;
}

const KEYS: Readonly<Record<string, string>> = {
  agentLayer: "agentLayers",
  kind: "kinds",
  layer: "layers",
  metric: "metrics",
  parameter: "params",
  routine: "routines",
  rule: "rules",
};

/** Where the next declaration of a kind goes in the document. */
function pathOf(program: Program, kind: string): DocumentPath {
  const lists: Readonly<Record<string, readonly unknown[]>> = {
    agentLayer: program.agentLayers,
    kind: program.kinds,
    layer: program.layers,
    metric: program.metrics,
    parameter: program.params,
    routine: program.routines,
    rule: program.rules,
  };
  const key = KEYS[kind];

  return key === undefined ? [kind] : [key, lists[kind]?.length ?? 0];
}

function recogniserOf(
  context: ParseContext,
  item: Stmt,
): { kind: string; recogniser: Recogniser; site: Site } {
  const site = siteOf(context, item);
  const entry = Object.entries(DECLARATION_RECOGNISERS).find(([kind, recogniser]) =>
    site.definition === undefined
      ? kind !== "routine" &&
        recogniser.methods.some(
          (method) =>
            site.callee.object !== undefined &&
            spell(method, context.language) === site.callee.method,
        )
      : kind === "routine",
  );
  if (entry === undefined) {
    const name = site.callee.method;

    return context.reject(
      item,
      site.callee.object === undefined ? `a call of ${name}` : `a call of the member ${name}`,
      `${name} is not a declaration of the motes dialect; the model is declared with its parameters (integer, real, choice), space (torus, bounded), kinds (patches, agents), setup, rule, metric, layer and ${context.language === "python" ? "agent_layer" : "agentLayer"}`,
    );
  }

  return { kind: entry[0], recogniser: entry[1], site };
}

/** What the declarations read so far say about the next: the order they come in, and which have been seen. */
class Sequence {
  #placed: Placed = { section: MODEL_SECTION, what: "the model" };

  readonly #counts = new Map<string, number>();

  public admit(context: ParseContext, item: Stmt, kind: string, section: number): void {
    if (section < this.#placed.section) {
      context.reject(
        item,
        `${kind} after ${this.#placed.what}`,
        `a program declares in this order: parameters, the space, kinds, routines, the setup, rules, metrics, layers and agent layers; the ${kind} comes before ${this.#placed.what}`,
      );
    }
    const seen = this.#counts.get(kind) ?? 0;
    if (["setup", "space"].includes(kind) && seen > 0) {
      context.reject(item, `a second ${kind}`, `a program has one ${kind}`);
    }
    this.#counts.set(kind, seen + 1);
    this.#placed = { section, what: `a ${kind}` };
  }
}

/** Where a top-level declaration is and what stands after it. */
interface Slot {
  readonly body: readonly Stmt[];
  readonly index: number;
  readonly last: Stmt | undefined;
}

function readDeclaration(
  context: ParseContext,
  program: Program,
  slot: Slot,
  cursor: number,
): number {
  const item = slot.body[slot.index];
  if (item === undefined) {
    throw new Error("a declaration has a statement");
  }
  if (isFooter(context, item)) {
    context.reject(
      item,
      "an export before the end",
      "the export of build is the last line of a program",
    );
  }
  const { kind, recogniser, site } = recogniserOf(context, item);
  const lead = context.layout.leading(cursor, item, "merged", false);
  const path = pathOf(program, kind);
  const next = slot.body[slot.index + 1]?.from ?? slot.last?.from ?? context.text.length;
  const reading = recogniser.read({ context, next, path, program, site });
  const trailing = context.layout.trailing(reading.head);
  reading.commit(triviaOf(context, path, { above: lead.above, blank: lead.blank, trailing }));
  context.span({ from: item.from, to: reading.end }, path);

  return Math.max(item.to, reading.end);
}

/**
 * Reads the statements of a program as a document.
 * @param context - The parse.
 * @param items - The statements of the program, from the language's syntax tree.
 * @returns The document, not yet validated.
 * @throws Rejection at the first construct outside the dialect.
 */
export function readProgram(
  context: ParseContext,
  items: readonly Stmt[],
): Omit<MotesDocument, "v"> {
  const [first, second, ...rest] = items;
  readImport(context, first);
  if (second === undefined) {
    return context.reject(
      { from: context.text.length, to: context.text.length },
      "a program with no model",
      "a program declares a model after its import",
    );
  }
  const model = readModel(context, second, first?.to ?? 0);
  const program = new Program();
  const sequence = new Sequence();
  const last = rest.at(-1);
  if (last === undefined || !isFooter(context, last)) {
    context.reject(
      last ?? second,
      "a program that does not end with its export",
      `a program ends with ${context.language === "python" ? "build = " : "export const build = "}${context.modelVariable ?? "model"}.build`,
    );
  }
  const body = rest.slice(0, -1);
  for (const item of body) {
    if (item.t === "definition" && item.decorators.length === 0) {
      context.routines.add(context.identifier(item, item.name));
    }
  }
  let cursor = model.end;
  body.forEach((item, index) => {
    const { kind, recogniser } = recogniserOf(context, item);
    sequence.admit(context, item, kind, recogniser.section);
    cursor = readDeclaration(context, program, { body, index, last }, cursor);
  });
  readFooter(context, last);
  if (program.space === undefined || program.setup === undefined) {
    return context.reject(
      { from: context.text.length, to: context.text.length },
      "an incomplete program",
      "a program declares a space and a setup",
    );
  }

  return {
    agentLayers: program.agentLayers,
    kinds: program.kinds,
    layers: program.layers,
    metrics: program.metrics,
    name: model.name,
    params: program.params,
    routines: program.routines,
    rules: program.rules,
    setup: program.setup,
    space: program.space,
    ...(model.title === undefined ? {} : { title: model.title }),
  };
}
