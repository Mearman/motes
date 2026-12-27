import { checkDocument } from "../../src/document/index.ts";
import { isRecord } from "./records.ts";
import type { MotesDocument, Statement, Trivia } from "../../src/document/index.ts";

/** What every statement and declaration is given: blank lines before, two comment lines above and a comment after. */
const FULL: Trivia = { b: 1, c: ["first line above", "second line above"], t: "after" };

/** What a comment block is given: blank lines only, the one thing a comment block carries. */
const BLANK: Trivia = { b: 1 };

function bodied(step: Statement): Statement {
  if (step.k === "if") {
    return {
      ...step,
      clauses: step.clauses.map((clause) => ({ ...clause, body: decoratedBody(clause.body) })),
      otherwise: decoratedBody(step.otherwise),
    };
  }
  if (step.k === "each" || step.k === "repeat" || step.k === "repeatUntil") {
    return { ...step, body: decoratedBody(step.body) };
  }

  return step;
}

/** A body with a comment block first and last, and every other statement with trivia in all three places. A statement after a comment block has a blank line before it, which is how a comment block stays a block. */
function decoratedBody(body: readonly Statement[]): Statement[] {
  const comment = (text: string): Statement => ({ k: "comment", text, trivia: BLANK });

  return [
    comment("first"),
    ...body.map((step) => ({ ...bodied(step), trivia: step.k === "comment" ? BLANK : FULL })),
    comment("last"),
  ];
}

/**
 * The document with trivia at every position a program has for it: the title, every declaration, every field of a kind, every statement of every body, a comment block at the start and end of every body (an empty body holds only comments), and comments of every kind beside each.
 * @param document - A valid document.
 * @returns A valid document that holds the same blocks with trivia everywhere.
 * @throws Error when the result is not valid, which is a defect of this helper.
 */
export function withTriviaEverywhere(document: MotesDocument): MotesDocument {
  const decorated: MotesDocument = {
    ...document,
    kinds: document.kinds.map((kind) => ({
      ...kind,
      fields: kind.fields.map((field) => ({ ...field, trivia: FULL })),
      trivia: FULL,
    })),
    layers: document.layers.map((layer) => ({ ...layer, trivia: FULL })),
    agentLayers: document.agentLayers.map((layer) => ({ ...layer, trivia: FULL })),
    metrics: document.metrics.map((metric) => ({ ...metric, trivia: FULL })),
    ...(document.constants === undefined
      ? {}
      : { constants: document.constants.map((constant) => ({ ...constant, trivia: FULL })) }),
    params: document.params.map((parameter) => ({ ...parameter, trivia: FULL })),
    rules: document.rules.map((rule) => ({
      ...rule,
      body: decoratedBody(rule.body),
      trivia: FULL,
    })),
    setup: { ...document.setup, body: decoratedBody(document.setup.body), trivia: FULL },
    space: { ...document.space, trivia: FULL },
    title: "the title",
  };
  const checked = checkDocument(decorated);
  if (!checked.ok) {
    throw new Error(`decorated document is invalid: ${JSON.stringify(checked.diagnostics)}`);
  }

  return checked.document;
}

/**
 * The text of every comment a document keeps: its title, the comment lines and trailing comments of its trivia, and its comment blocks.
 * @param value - A document, or part of one.
 * @returns The texts, sorted.
 */
export function commentsOf(value: unknown): string[] {
  const found: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);

      return;
    }
    if (typeof node !== "object" || node === null) {
      return;
    }
    for (const [key, member] of Object.entries(node)) {
      if (key === "trivia" && isRecord(member)) {
        const { c: lines, t: trailing } = member;
        if (Array.isArray(lines)) {
          found.push(...lines.filter((line): line is string => typeof line === "string"));
        }
        if (typeof trailing === "string") {
          found.push(trailing);
        }
      } else if (key === "title" && typeof member === "string") {
        found.push(member);
      } else if (
        key === "text" &&
        "k" in node &&
        node.k === "comment" &&
        typeof member === "string"
      ) {
        found.push(member);
      } else {
        visit(member);
      }
    }
  };
  visit(value);

  return found.toSorted();
}
