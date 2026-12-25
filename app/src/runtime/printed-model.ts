import { typescriptLanguage } from "@codemirror/lang-javascript";
import * as api from "@mearman/motes-wasm/model";
import type { ModelDefinition, ModelWorld, Values } from "@mearman/motes-wasm";
import { TYPESCRIPT_MODEL_IMPORT as IMPORT } from "./code-language.ts";
import type { Probes } from "./traced-program.ts";

/** What a printed program exports: the function that builds its world from a seed and the parameters' values. */
export type BuildWorld = (seed: number, values?: Values) => ModelWorld;

/** What a program written with the model API exports: `build`, and the model's `definition` when the program exports it, as a model written as code does and a printed program does not. */
export interface LoadedProgram {
  readonly build: BuildWorld;
  readonly definition: (() => ModelDefinition) | undefined;
}

/** What a traced program (`tracedProgram`) exports: its `build`, and what sets the listener its steps are told to. */
export interface LoadedTrace {
  readonly build: BuildWorld;
  readonly listen: (probes: Probes) => void;
}

/** The name the model API is published under while a program is loaded, which its rewritten import reads; the program's one import of the API's functions cannot be resolved by its package name from a module loaded from text. */
const API_GLOBAL = "motesModelApi";

const loaded = new Map<string, Promise<object>>();

/** A node of the tree the TypeScript grammar parses a program to. */
type SyntaxNode = ReturnType<typeof typescriptLanguage.parser.parse>["topNode"];

/** The nodes of the TypeScript grammar that are types alone and are taken out whole: an annotation, a declaration of a type, and the type arguments and parameters of a call or a routine. */
const TYPE_NODES: ReadonlySet<string> = new Set([
  "InterfaceDeclaration",
  "TypeAliasDeclaration",
  "TypeAnnotation",
  "TypeArgList",
  "TypeParamList",
]);
/** The declarations of a type, which an `export` before them goes with. */
const TYPE_DECLARATIONS: ReadonlySet<string> = new Set([
  "InterfaceDeclaration",
  "TypeAliasDeclaration",
]);
/** The operators whose right operand is a type: the expression is kept and the operator and type go. */
const TYPE_OPERATORS: ReadonlySet<string> = new Set(["as", "satisfies"]);

/**
 * The range of the text a node of the TypeScript grammar takes out of the program for it to run as JavaScript, or undefined for a node that is kept.
 * @param node - The node.
 * @param source - The program.
 * @returns The range, from its first character to the one after its last.
 */
function typeRange(node: SyntaxNode, source: string): readonly [number, number] | undefined {
  const { parent } = node;
  if (TYPE_NODES.has(node.name)) {
    return TYPE_DECLARATIONS.has(node.name) && parent?.name === "ExportDeclaration"
      ? [parent.from, parent.to]
      : [node.from, node.to];
  }
  // A whole import of types (`import type { ... }`), or one name imported as a type with the comma before it, or after it when it is the first.
  if (node.name === "ImportDeclaration" && node.firstChild?.nextSibling?.name === "type") {
    return [node.from, node.to];
  }
  if (node.name === "type" && parent?.name === "ImportGroup") {
    const name = node.nextSibling;
    const before = node.prevSibling;
    const after = name?.nextSibling;
    if (name === null) {
      return undefined;
    }
    if (before?.name === ",") {
      return [before.from, name.to];
    }

    return [node.from, after?.name === "," ? after.to : name.to];
  }
  // `value as Type` and `value satisfies Type` keep the value.
  if (TYPE_OPERATORS.has(node.name) && parent?.name === "BinaryExpression") {
    const operand = node.prevSibling;

    return operand === null ? undefined : [operand.to, parent.to];
  }
  // The non-null assertion `value!`, and the `?` of an optional parameter.
  if (
    (node.name === "LogicOp" &&
      parent?.name === "PostfixExpression" &&
      source.slice(node.from, node.to) === "!") ||
    (node.name === "Optional" && parent?.name === "ParamList")
  ) {
    return [node.from, node.to];
  }

  return undefined;
}

/** A range of a text taken out, and what is put in its place. */
interface Edit {
  readonly from: number;
  readonly insert: string;
  readonly to: number;
}

/**
 * A text with some of its ranges replaced.
 * @param text - The text.
 * @param edits - The replacements, in the order of the text and never overlapping.
 * @returns The new text.
 */
function edited(text: string, edits: readonly Edit[]): string {
  return edits.reduceRight(
    (result, { from, insert, to }) => result.slice(0, from) + insert + result.slice(to),
    text,
  );
}

/**
 * The offset in a text of what stands at an offset once some of its ranges are replaced; anywhere in a replacement is the start of the range it replaces.
 * @param edits - The replacements, in the order of the text and never overlapping.
 * @param offset - An offset in the new text.
 * @returns The offset in the old one.
 */
function offsetBefore(edits: readonly Edit[], offset: number): number {
  let removed = 0;
  for (const { from, insert, to } of edits) {
    const start = from - removed;
    if (offset < start) {
      break;
    }
    if (offset < start + insert.length) {
      return from;
    }
    removed += to - from - insert.length;
  }

  return offset + removed;
}

/**
 * What is types alone in a program written in TypeScript, found by the TypeScript grammar.
 * @param source - The program.
 * @returns The ranges to take out for it to run as JavaScript.
 */
function typesIn(source: string): readonly Edit[] {
  const ranges: Edit[] = [];
  // The nodes are met in the order of the text, so a node inside a range already taken out is skipped and the ranges never overlap.
  let covered = 0;
  typescriptLanguage.parser.parse(source).iterate({
    enter: (ref) => {
      if (ref.from < covered) {
        return false;
      }
      const range = typeRange(ref.node, source);
      if (range === undefined) {
        return undefined;
      }
      const [from, to] = range;
      ranges.push({ from, insert: "", to });
      covered = to;

      return false;
    },
  });

  return ranges;
}

/**
 * A program written in TypeScript as the JavaScript it runs as: what is types alone taken out, found by the TypeScript grammar, and nothing else changed. That is every annotation, an interface, a type alias, an import of types, type arguments and parameters, `as` and `satisfies` with their type, a non-null assertion and the `?` of an optional parameter; what TypeScript compiles to code of its own (an enum, a parameter property) is left, and fails to load as JavaScript.
 * @param source - The program.
 * @returns The JavaScript.
 */
export function withoutTypes(source: string): string {
  return edited(source, typesIn(source));
}

/** A program as the module it is loaded as. */
interface Loadable {
  /** The address of the module's text. */
  readonly address: string;
  /** The offset in the program of what stands at an offset of the module's text. */
  readonly offsetOf: (offset: number) => number;
  /** The module's text. */
  readonly text: string;
}

/** What the address of a loaded program begins with. */
const ADDRESS = "data:text/javascript;charset=utf-8,";

/**
 * A program as the module it is loaded as: its types taken out, and its import of the model API read from the API this bundle carries.
 * @param source - The program.
 * @returns The module.
 * @throws Error when the program has no import of the model API.
 */
function loadableOf(source: string): Loadable {
  const types = typesIn(source);
  const typeless = edited(source, types);
  const found = IMPORT.exec(typeless);
  if (found === null) {
    throw new Error("the program has no import of the model API");
  }
  const [whole] = found;
  const imports: readonly Edit[] = [
    {
      from: found.index,
      insert: whole.replace(IMPORT, `const {$1} = globalThis.${API_GLOBAL};`),
      to: found.index + whole.length,
    },
  ];
  const text = edited(typeless, imports);

  return {
    address: `${ADDRESS}${encodeURIComponent(text)}`,
    offsetOf: (offset) => offsetBefore(types, offsetBefore(imports, offset)),
    text,
  };
}

/** The place of a loaded program that a stack names: the program's own address, whose colons are all encoded, then the line and the column. */
const PLACE = /data:text\/javascript;charset=utf-8,[^\s:]*:(?<line>\d+):(?<column>\d+)/u;

/**
 * Where in a program an error was thrown: the innermost of its own functions that the error's stack names, since the model API's functions a program calls throw from outside it.
 * @param source - The program that was loaded and ran.
 * @param error - What it threw.
 * @returns The offset in the program as written, or undefined when the engine's stack names no place in it.
 */
export function thrownAt(source: string, error: unknown): number | undefined {
  const place = error instanceof Error ? PLACE.exec(error.stack ?? "")?.groups : undefined;
  if (place === undefined) {
    return undefined;
  }
  const { offsetOf, text } = loadableOf(source);
  const before = text.split("\n").slice(0, Number(place.line) - 1);
  const start = before.reduce((offset, line) => offset + line.length + 1, 0);

  return offsetOf(start + Number(place.column) - 1);
}

function isBuild(value: unknown): value is BuildWorld {
  return typeof value === "function";
}

function isListen(value: unknown): value is LoadedTrace["listen"] {
  return typeof value === "function";
}

function isDefinition(value: unknown): value is () => ModelDefinition {
  return typeof value === "function";
}

/**
 * Loads a program written with the model API as a module, so the stage runs exactly what the code shows: generated code or code written by hand, not an interpreter. Its import of the model API is read from the API this bundle carries, and its type annotations are taken out (`withoutTypes`). A text loaded once is not loaded again.
 * @param source - The program.
 * @returns The module's exports.
 * @throws Error when the text has no import of the model API, or the error loading the module raised.
 */
async function moduleOf(source: string): Promise<object> {
  const known = loaded.get(source);
  if (known !== undefined) {
    return known;
  }
  const loading = (async (): Promise<object> => {
    const { address } = loadableOf(source);
    Reflect.set(globalThis, API_GLOBAL, api);
    const module: unknown = await import(/* @vite-ignore */ address);
    if (typeof module !== "object" || module === null) {
      throw new Error("the program is not a module");
    }

    return module;
  })();
  loaded.set(source, loading);

  return loading;
}

function buildOf(module: object): BuildWorld {
  const build: unknown = Reflect.get(module, "build");
  if (!isBuild(build)) {
    throw new Error("the program exports no build");
  }

  return build;
}

/**
 * Loads a program written with the model API (`moduleOf`) and gives its exports.
 * @param source - The program.
 * @returns The program's `build`, and its `definition` when it exports one.
 * @throws Error when the text has no import of the model API or exports no `build`, or the error loading the module raised.
 */
export async function loadProgram(source: string): Promise<LoadedProgram> {
  const module = await moduleOf(source);
  const definition: unknown = Reflect.get(module, "definition");

  return {
    build: buildOf(module),
    definition: isDefinition(definition) ? definition : undefined,
  };
}

/**
 * Loads a traced program (`tracedProgram`).
 * @param source - The program.
 * @returns The program's `build` and `listen`.
 * @throws Error when the text is no traced program, or the error loading the module raised.
 */
export async function loadTracedProgram(source: string): Promise<LoadedTrace> {
  const module = await moduleOf(source);
  const listen: unknown = Reflect.get(module, "listen");
  if (!isListen(listen)) {
    throw new Error("the program tells of no steps");
  }

  return { build: buildOf(module), listen };
}

/**
 * Loads a model's printed TypeScript, the program the TypeScript view shows, and gives its `build` (`loadProgram`).
 * @param source - The printed program.
 * @returns The program's `build`.
 * @throws Error when the text has no import of the model API or exports no `build`.
 */
export async function loadPrintedModel(source: string): Promise<BuildWorld> {
  return (await loadProgram(source)).build;
}
