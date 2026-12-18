import { typescriptLanguage } from "@codemirror/lang-javascript";
import * as api from "@mearman/motes-wasm/model";
import type { ModelDefinition, ModelWorld, Values } from "@mearman/motes-wasm";
import { TYPESCRIPT_MODEL_IMPORT as IMPORT } from "./code-language.ts";

/** What a printed program exports: the function that builds its world from a seed and the parameters' values. */
export type BuildWorld = (seed: number, values?: Values) => ModelWorld;

/** What a program written with the model API exports: `build`, and the model's `definition` when the program exports it, as a model written as code does and a printed program does not. */
export interface LoadedProgram {
  readonly build: BuildWorld;
  readonly definition: (() => ModelDefinition) | undefined;
}

/** The name the model API is published under while a program is loaded, which its rewritten import reads; the program's one import of the API's functions cannot be resolved by its package name from a module loaded from text. */
const API_GLOBAL = "motesModelApi";

const loaded = new Map<string, Promise<LoadedProgram>>();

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

/**
 * A program written in TypeScript as the JavaScript it runs as: what is types alone taken out, found by the TypeScript grammar, and nothing else changed. That is every annotation, an interface, a type alias, an import of types, type arguments and parameters, `as` and `satisfies` with their type, a non-null assertion and the `?` of an optional parameter; what TypeScript compiles to code of its own (an enum, a parameter property) is left, and fails to load as JavaScript.
 * @param source - The program.
 * @returns The JavaScript.
 */
export function withoutTypes(source: string): string {
  const ranges: (readonly [number, number])[] = [];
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
      ranges.push(range);
      covered = range[1];

      return false;
    },
  });

  return ranges.reduceRight((text, [from, to]) => text.slice(0, from) + text.slice(to), source);
}

function isBuild(value: unknown): value is BuildWorld {
  return typeof value === "function";
}

function isDefinition(value: unknown): value is () => ModelDefinition {
  return typeof value === "function";
}

/**
 * Loads a program written with the model API as a module and gives its exports, so the stage runs exactly what the code shows: generated code or code written by hand, not an interpreter. Its import of the model API is read from the API this bundle carries, and its type annotations are taken out (`withoutTypes`). A text loaded once is not loaded again.
 * @param source - The program.
 * @returns The program's `build`, and its `definition` when it exports one.
 * @throws Error when the text has no import of the model API or exports no `build`, or the error loading the module raised.
 */
export async function loadProgram(source: string): Promise<LoadedProgram> {
  const known = loaded.get(source);
  if (known !== undefined) {
    return known;
  }
  const loading = (async (): Promise<LoadedProgram> => {
    if (!IMPORT.test(source)) {
      throw new Error("the program has no import of the model API");
    }
    Reflect.set(globalThis, API_GLOBAL, api);
    const module: unknown = await import(
      /* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(
        withoutTypes(source).replace(IMPORT, `const {$1} = globalThis.${API_GLOBAL};`),
      )}`
    );
    if (typeof module !== "object" || module === null) {
      throw new Error("the program is not a module");
    }
    const build: unknown = Reflect.get(module, "build");
    if (!isBuild(build)) {
      throw new Error("the program exports no build");
    }
    const definition: unknown = Reflect.get(module, "definition");

    return { build, definition: isDefinition(definition) ? definition : undefined };
  })();
  loaded.set(source, loading);

  return loading;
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
