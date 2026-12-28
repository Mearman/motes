import { annotated } from "./routine-annotations.ts";
import { API_MEMBER_NAMES, restoreIdentifier, spell, unspell } from "./print-api.ts";
import { Layout } from "./parse-layout.ts";
import { MoteKinds } from "./mote-kinds.ts";
import { Rejection } from "./parse-syntax.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { Facts } from "./mote-kinds.ts";
import type { Language } from "./print-precedence.ts";
import type { Range, Syntax } from "./parse-syntax.ts";
import type { Kind } from "./schema.ts";
import type { Span } from "./print-writer.ts";

/** What a parse knows while it reads a program: the language, the text, the names the program has declared so far, the comments claimed and the source map being built. */
export class ParseContext {
  /** The names the program imported from the model API, by their TypeScript names. */
  public readonly imported = new Set<string>();

  /** The kinds of the motes the locals hold and the local scopes. */
  public readonly kinds: MoteKinds;

  /** The kinds declared, by the variable that holds each. */
  public readonly kindVariables = new Map<string, string>();

  /** The kinds declared, by id. */
  public readonly kindsById = new Map<string, Kind>();

  /** The language. */
  public readonly language: Language;

  /** The comments and the lines of the text. */
  public readonly layout: Layout;

  /** The reporters and procedures the program defines, which a call may name, by id, each with the annotation of its result: all of them before any is read, since one may call another defined after it. */
  public readonly routines = new Map<string, string | undefined>();

  /** The index of each tier declared, by the variable that holds it. */
  public readonly tierVariables = new Map<string, number>();

  /** The name of each tier declared, by the variable that holds it. */
  public readonly tierIds = new Map<string, string>();

  /** The parameters declared, by the variable that holds each. */
  public readonly parameterVariables = new Map<string, string>();

  /** The constants declared, by the variable that holds each. */
  public readonly constantVariables = new Map<string, string>();

  /** The line, counted from 0, of each declaration the program binds to a variable: all of them before any is read, so a name read above its declaration is told from one that has none. */
  public readonly declaredOn = new Map<string, number>();

  /** The text. */
  public readonly text: string;

  /** The variable the model is bound to, once it is declared. */
  public modelVariable: string | undefined;

  readonly #spans: Span[] = [];

  /**
   * Starts a parse of a text read as a syntax tree.
   * @param language - The language.
   * @param text - The text.
   * @param syntax - What the language's tree says of it.
   */
  public constructor(language: Language, text: string, syntax: Syntax) {
    this.language = language;
    this.text = text;
    this.layout = new Layout(text, syntax.comments);
    const kindsById = this.kindsById;
    const facts: Facts = {
      kinds: kindsById,
      get patch(): Kind | undefined {
        return [...kindsById.values()].find((kind) => kind.patch);
      },
      resultKind: (reporter) => {
        const gives = annotated(language, this.routines.get(reporter), this.kindVariables);

        return typeof gives === "object" ? gives.kind : undefined;
      },
    };
    this.kinds = new MoteKinds(facts);
  }

  /** The source map built so far, outermost first and in the order of the starts, as the printers give theirs. */
  public get spans(): readonly Span[] {
    return this.#spans.toSorted((a, b) => a.start - b.start || b.end - a.end);
  }

  /**
   * Records the variable the model is declared into.
   * @param variable - Its name.
   */
  public declareModel(variable: string): void {
    this.modelVariable = variable;
  }

  /**
   * Records that a range of the text is a node of the document.
   * @param range - The range.
   * @param path - The node's path.
   */
  public span(range: Range, path: DocumentPath): void {
    this.#spans.push({ end: range.to, path, start: range.from });
  }

  /**
   * Extends the range of a node already recorded to end later: a coupling's span runs on over the hooks declared after it.
   * @param path - The node's path.
   * @param to - Where it now ends.
   * @throws Error when no range of the node is recorded.
   */
  public extendSpan(path: DocumentPath, to: number): void {
    const key = JSON.stringify(path);
    const index = this.#spans.findIndex((span) => JSON.stringify(span.path) === key);
    const found = this.#spans[index];
    if (found === undefined) {
      throw new Error(`no range of ${key} is recorded`);
    }
    this.#spans[index] = { ...found, end: Math.max(found.end, to) };
  }

  /**
   * Refuses the program.
   * @param range - Where.
   * @param construct - What is there.
   * @param reason - Why it is refused and what the dialect has instead.
   * @throws Rejection always.
   */
  public reject(range: Range, construct: string, reason: string): never {
    throw new Rejection(range, construct, reason);
  }

  /**
   * The identifier a name written in the program stands for.
   * @param range - Where the name is.
   * @param printed - The name as written.
   * @returns The document's identifier.
   * @throws Rejection when the name is a reserved word or a member of the model API that the dialect writes with an added underscore.
   */
  public identifier(range: Range, printed: string): string {
    const restored = restoreIdentifier(printed);
    if (restored === undefined) {
      this.reject(
        range,
        `the name ${printed}`,
        `${printed} is a reserved word or a name of the model API, which the dialect writes as ${printed}_ when a model uses it as its own name`,
      );
    }

    return restored;
  }

  /**
   * The tier a name written in the program refers to.
   * @param name - The name as written.
   * @returns The tier's name, or `undefined` when no tier is held by that variable.
   */
  public tierNamed(name: string): string | undefined {
    return this.tierIds.get(name);
  }

  /**
   * The routine a name written in the program calls.
   * @param printed - The name as written.
   * @returns The routine's id, or `undefined` when the program defines no routine by that name.
   */
  public routineNamed(printed: string): string | undefined {
    const restored = restoreIdentifier(printed);

    return restored !== undefined && this.routines.has(restored) ? restored : undefined;
  }

  /**
   * The TypeScript name of a member of the model API as the program wrote it.
   * @param name - The name as written.
   * @returns The TypeScript name, or `undefined` when the model API has no member by that name in the language.
   */
  public member(name: string): string | undefined {
    const typescript = unspell(name, this.language);

    return API_MEMBER_NAMES.has(typescript) && spell(typescript, this.language) === name
      ? typescript
      : undefined;
  }
}
