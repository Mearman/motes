import { DocumentVersionError, migrateDocument } from "./migrations.ts";
import { documentSchema } from "./schema.ts";
import { issueWords } from "./schema-words.ts";
import { validateDocument } from "./validate.ts";
import type * as z from "zod/mini";
import type { Diagnostic, DocumentPath } from "./diagnostics.ts";
import type { MotesDocument } from "./schema.ts";

/** The outcome of reading a document: the valid document, or every finding. */
export type CheckResult =
  | { readonly diagnostics: readonly Diagnostic[]; readonly ok: false }
  | { readonly document: MotesDocument; readonly ok: true };

/** Whether an issue says a union's value is of the wrong type altogether, which is no help in saying which branch was meant. */
function isTypeMismatchAtRoot(issue: z.core.$ZodIssue): boolean {
  return issue.code === "invalid_type" && issue.path.length === 0;
}

/**
 * The issues of the branch of a union the value was most likely meant for: the first branch that does not reject it for its type alone, since a node object is rejected by the number branch for its type and by its own branch for the real reason.
 */
function likelyBranch(
  branches: readonly (readonly z.core.$ZodIssue[])[],
): readonly z.core.$ZodIssue[] | undefined {
  return branches.find((issues) => !issues.some(isTypeMismatchAtRoot)) ?? branches[0];
}

function noMatchMessage(issue: z.core.$ZodIssueInvalidUnion): string {
  const note =
    "note" in issue && typeof issue.note === "string"
      ? issue.note
      : "The value matches no kind of block";

  return issue.discriminator === undefined
    ? `${note}.`
    : `${note} (its ${issue.discriminator} names none).`;
}

function diagnose(issue: z.core.$ZodIssue, base: DocumentPath): readonly Diagnostic[] {
  const path = [...base, ...issue.path.map((key) => (typeof key === "symbol" ? String(key) : key))];
  if (issue.code === "invalid_union") {
    const branch = likelyBranch(issue.errors);
    if (branch !== undefined) {
      return branch.flatMap((inner) => diagnose(inner, path));
    }

    return [
      {
        message: noMatchMessage(issue),
        path,
        rule: "schema",
      },
    ];
  }

  const key = path.at(-1);

  return [
    { message: issueWords(issue, typeof key === "string" ? key : undefined), path, rule: "schema" },
  ];
}

/**
 * Reads a document of any version from untrusted input: brings it to the current version, checks its shape against the schema and then every rule of the validator.
 * @param input - The document as parsed from storage or a link, of unknown shape.
 * @returns The valid document, or the findings, each with its path and the rule broken; an unreadable version is one finding of the `version` rule.
 */
export function checkDocument(input: unknown): CheckResult {
  let migrated: unknown;
  try {
    migrated = migrateDocument(input);
  } catch (error) {
    if (error instanceof DocumentVersionError) {
      return { diagnostics: [{ message: error.message, path: ["v"], rule: "version" }], ok: false };
    }
    throw error;
  }
  const parsed = documentSchema.safeParse(migrated, { reportInput: true });
  if (!parsed.success) {
    return { diagnostics: parsed.error.issues.flatMap((issue) => diagnose(issue, [])), ok: false };
  }
  const diagnostics = validateDocument(parsed.data);

  return diagnostics.length === 0
    ? { document: parsed.data, ok: true }
    : { diagnostics, ok: false };
}
