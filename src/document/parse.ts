import { checkDocument } from "./check.ts";
import { ParseContext } from "./parse-context.ts";
import { readProgram } from "./parse-program.ts";
import { pythonSyntax } from "./parse-python-syntax.ts";
import { Rejection } from "./parse-syntax.ts";
import { typescriptSyntax } from "./parse-typescript-syntax.ts";
import { DOCUMENT_VERSION } from "./schema.ts";
import type { DocumentPath, RuleId } from "./diagnostics.ts";
import type { Language } from "./print-precedence.ts";
import type { Range, Syntax } from "./parse-syntax.ts";
import type { MotesDocument } from "./schema.ts";
import type { Span } from "./print-writer.ts";

/** Where a finding comes from: the language's grammar could not read the text, the text is outside the motes dialect, or it reads as a document that breaks one of the document's rules. */
export type ParseOrigin = "dialect" | "document" | "syntax";

/** One reason a text is not a program of the motes dialect, with where it is. */
export interface ParseDiagnostic {
  /** The column of the start, counted from 1 in UTF-16 units. */
  readonly column: number;
  /** What the text holds at this place, as a person would name it. */
  readonly construct: string;
  /** The offset of the first character, from 0. */
  readonly from: number;
  /** The line of the start, counted from 1. */
  readonly line: number;
  /** Where the finding comes from. */
  readonly origin: ParseOrigin;
  /** Why the construct is refused and what the dialect has instead, or what the document's rule demands. */
  readonly reason: string;
  /** The document's rule that is broken, for a finding of the document. */
  readonly rule?: RuleId;
  /** The offset after the last character. */
  readonly to: number;
}

/** A program read as a document, with the source map of the program's own text. */
export interface ParsedProgram {
  /** The document. */
  readonly document: MotesDocument;
  /** The ranges of the text that are nodes of the document: the same representation, and the same ranges for the text a printer writes, as `printTypeScript` and `printPython` give. */
  readonly spans: readonly Span[];
}

/** What reading a program gives: the document, or every reason it is outside the dialect. */
export type ParseResult =
  | ({ readonly ok: true } & ParsedProgram)
  | { readonly diagnostics: readonly ParseDiagnostic[]; readonly ok: false };

const NO_PLACE =
  "a comment here has no place in the document; put it on a line of its own above a statement or declaration, or at the end of the first line of one";

function diagnose(
  context: ParseContext,
  range: Range,
  fields: Pick<ParseDiagnostic, "construct" | "origin" | "reason"> & { rule?: RuleId },
): ParseDiagnostic {
  const { layout } = context;

  return {
    column: layout.columnOf(range.from) + 1,
    from: range.from,
    line: layout.lineOf(range.from) + 1,
    to: range.to,
    ...fields,
  };
}

function isPrefix(prefix: DocumentPath, path: DocumentPath): boolean {
  return prefix.length <= path.length && prefix.every((step, index) => step === path[index]);
}

function documentFindings(context: ParseContext, candidate: unknown): ParseDiagnostic[] {
  const result = checkDocument(candidate);
  if (result.ok) {
    return [];
  }

  return result.diagnostics.map((finding) => {
    const spans = context.spans.filter((span) => isPrefix(span.path, finding.path));
    const nearest = spans.reduce<Span | undefined>(
      (best, span) => (best === undefined || span.path.length >= best.path.length ? span : best),
      undefined,
    );

    return diagnose(
      context,
      { from: nearest?.start ?? 0, to: nearest?.end ?? 0 },
      {
        construct: `the document's rule ${finding.rule}`,
        origin: "document",
        reason: `${finding.message} (the rule ${finding.rule}, at ${finding.path.join(".")})`,
        rule: finding.rule,
      },
    );
  });
}

function parse(language: Language, text: string, syntaxOf: (text: string) => Syntax): ParseResult {
  const syntax = syntaxOf(text);
  const context = new ParseContext(language, text, syntax);
  if (syntax.errors.length > 0) {
    return {
      diagnostics: syntax.errors.map((range) =>
        diagnose(context, range, {
          construct: "a syntax error",
          origin: "syntax",
          reason: `the text is not valid ${language === "python" ? "Python" : "TypeScript"} here, so it cannot be read as a program`,
        }),
      ),
      ok: false,
    };
  }
  try {
    const read = readProgram(context, syntax.items);
    const [stray] = context.layout.unclaimed();
    if (stray !== undefined) {
      return context.reject(stray, "a comment with no place", NO_PLACE);
    }
    const document: MotesDocument = {
      ...read,
      ...(read.title === undefined ? {} : { title: read.title }),
      v: DOCUMENT_VERSION,
    };
    const findings = documentFindings(context, document);

    return findings.length > 0
      ? { diagnostics: findings, ok: false }
      : { document, ok: true, spans: context.spans };
  } catch (error) {
    if (error instanceof Rejection) {
      return {
        diagnostics: [
          diagnose(context, error.range, {
            construct: error.construct,
            origin: "dialect",
            reason: error.message,
          }),
        ],
        ok: false,
      };
    }
    throw error;
  }
}

/**
 * Reads a TypeScript program of the motes dialect as a document: the program the TypeScript printer writes, in any formatting the dialect allows (white space, line breaks, redundant parentheses, either quote, a trailing comma, a hexadecimal or decimal salt, a block comment), keeping its comments and blank lines as the document's trivia. The dialect is read with the JavaScript grammar of Lezer, so nothing here needs WebAssembly or the TypeScript compiler.
 * @param text - The program.
 * @returns The document and the source map of `text`, or the first construct outside the dialect (or every place the grammar could not read) with its line, column and reason.
 */
export function parseTypeScript(text: string): ParseResult {
  return parse("typescript", text, typescriptSyntax);
}

/**
 * Reads a Python program of the motes dialect as a document, as `parseTypeScript` does for TypeScript: the program the Python printer writes, in any formatting the dialect allows, with its comments and blank lines kept. A program is read with the Python grammar of Lezer, with no WebAssembly.
 * @param text - The program.
 * @returns The document and the source map of `text`, or the first construct outside the dialect (or every place the grammar could not read) with its line, column and reason.
 */
export function parsePython(text: string): ParseResult {
  return parse("python", text, pythonSyntax);
}
