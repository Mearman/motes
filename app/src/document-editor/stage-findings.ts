import { pathAt, printTypeScript, tiersOf } from "@mearman/motes/document";
import type { Diagnostic, DocumentPath, MotesDocument } from "@mearman/motes/document";
import type { ModelCallback } from "@mearman/motes-wasm";
import type { StageFailure } from "../workbench/status-store.ts";
import type { CodeText } from "./controller.ts";
import { spansOfPath } from "./selection.ts";

/** Which part of the document a failure is marked on: the rule or other declaration that failed, or the step it failed at. */
export type FailedPart = "declaration" | "step";

/** What stopped the stage, at a place of the document. */
export interface StageFinding extends Pick<Diagnostic, "message" | "path"> {
  readonly part: FailedPart;
}

/** The members of a node that hold a list of statements, so the member and an index after it name a statement. */
const STATEMENT_LISTS: ReadonlySet<number | string | undefined> = new Set([
  "body",
  "down",
  "otherwise",
  "up",
]);

/**
 * The declaration a callback of the running program was printed from.
 * @param document - The document the program was printed from.
 * @param callback - The callback.
 * @returns Its path, or undefined when the document declares nothing of its name.
 */
function declarationOf(document: MotesDocument, callback: ModelCallback): DocumentPath | undefined {
  const at = (path: DocumentPath, index: number): DocumentPath | undefined =>
    index < 0 ? undefined : [...path, index];
  const tiers = tiersOf(document);
  switch (callback.role) {
    case "constant":
      return at(
        ["constants"],
        (document.constants ?? []).findIndex(({ id }) => id === callback.name),
      );
    case "coupling":
      return at(
        ["couplings"],
        (document.couplings ?? []).findIndex(({ name }) => name === callback.name),
      );
    case "field":
      for (const { kinds, path } of tiers) {
        for (const [index, kind] of kinds.entries()) {
          if (kind.id === callback.kind) {
            return at(
              [...path, "kinds", index, "fields"],
              kind.fields.findIndex(({ id }) => id === callback.name),
            );
          }
        }
      }

      return undefined;
    case "layer": {
      const patches = document.layers.findIndex(({ label }) => label === callback.label);

      return patches === -1
        ? at(
            ["agentLayers"],
            document.agentLayers.findIndex(({ label }) => label === callback.label),
          )
        : ["layers", patches];
    }
    case "metric":
      return at(
        ["metrics"],
        document.metrics.findIndex(({ id }) => id === callback.name),
      );
    case "rule": {
      const tier = tiers.find(({ id }) => id === callback.tier);

      return tier === undefined
        ? undefined
        : at(
            [...tier.path, "rules"],
            tier.rules.findIndex(({ name }) => name === callback.name),
          );
    }
    case "setup":
    case "space": {
      const tier = tiers.find(({ id }) => id === callback.tier);

      return tier === undefined ? undefined : [...tier.path, callback.role];
    }
    default:
      throw new Error(`Unknown callback ${JSON.stringify(callback satisfies never)}`);
  }
}

/** The member of a metric or a reporter that holds the value it gives, which is evaluated after its statements. */
const RESULT = "e";

/**
 * The step that holds a node: the innermost statement, or the value a metric or a reporter gives.
 * @param path - The node's path.
 * @returns The step's path, or undefined for a node outside both, as a parameter's.
 */
function stepAt(path: DocumentPath): DocumentPath | undefined {
  const statement = path.findLastIndex(
    (step, at) => typeof step === "number" && STATEMENT_LISTS.has(path[at - 1]),
  );
  const index = statement === -1 ? path.indexOf(RESULT) : statement;

  return index === -1 ? undefined : path.slice(0, index + 1);
}

/**
 * What stopped the stage, on the document it ran: the rule, setup or other declaration that failed, and the step that was running when the engine's stack says where, which a routine the rule calls may hold.
 * @param document - The document the editor shows.
 * @param failure - What stopped the stage.
 * @returns The findings; none when the stage ran another document than this one, as it does until an edit is built.
 */
export function stageFindings(
  document: MotesDocument,
  failure: StageFailure,
): readonly StageFinding[] {
  const printed = printTypeScript(document);
  if (failure.source !== printed.text) {
    return [];
  }
  const { callback, message, offset } = failure;
  const declaration = callback === undefined ? undefined : declarationOf(document, callback);
  const node = offset === undefined ? undefined : pathAt(printed, offset);
  const step = node === undefined ? undefined : stepAt(node);

  return [
    ...(declaration === undefined
      ? []
      : [{ message, part: "declaration" as const, path: declaration }]),
    ...(step === undefined ? [] : [{ message, part: "step" as const, path: step }]),
  ];
}

/** A range of a code view's text to mark, and why. */
export interface CodeMark {
  readonly from: number;
  readonly message: string;
  /** Which part of a document it is, for a failure marked on more than one. */
  readonly part?: FailedPart;
  /** What ran the model and failed. */
  readonly source: "Python" | "Stage";
  readonly to: number;
}

/**
 * Where findings fall in a code view: the first line each node prints, since a rule's or a loop's own words are on it and the rest is what it holds.
 * @param code - What the code view shows.
 * @param findings - The findings.
 * @returns The ranges; none in text that is refused.
 */
export function marksOf(code: CodeText, findings: readonly StageFinding[]): readonly CodeMark[] {
  return findings.flatMap(({ message, part, path }) => {
    const [span] = spansOfPath(code, path);
    if (span === undefined) {
      return [];
    }
    const newline = code.text.indexOf("\n", span.start);

    return [
      {
        from: span.start,
        message,
        part,
        source: "Stage",
        to: newline === -1 ? span.end : Math.min(newline, span.end),
      },
    ];
  });
}

/**
 * Where the stage stopped in code it runs as it was written: the line the error was thrown at.
 * @param text - The code the view shows.
 * @param failure - What stopped the stage.
 * @returns The range; none when the stage ran other code, as it does until an edit is built, or does not say where it stopped.
 */
export function failureMarks(text: string, failure: StageFailure): readonly CodeMark[] {
  const { message, offset, source } = failure;
  if (offset === undefined || source !== text) {
    return [];
  }
  const newline = text.indexOf("\n", offset);

  return [{ from: offset, message, source: "Stage", to: newline === -1 ? text.length : newline }];
}

/** An exception Python code raised at a line of it. */
export interface Raised {
  /** The line, counted from 1. */
  readonly line: number;
  readonly message: string;
}

/**
 * Where an exception falls in the code that raised it: its whole line.
 * @param text - The code.
 * @param raised - The exception.
 * @returns The range.
 */
export function markOfRaised(text: string, raised: Raised): CodeMark {
  const lines = text.split("\n");
  const from = lines
    .slice(0, raised.line - 1)
    .reduce((offset, line) => offset + line.length + 1, 0);

  return {
    from,
    message: raised.message,
    source: "Python",
    to: from + (lines[raised.line - 1]?.length ?? 0),
  };
}
