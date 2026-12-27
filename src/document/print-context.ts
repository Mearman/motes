import { renameIdentifier, spell } from "./print-api.ts";
import { expressionNumber, stringLiteral } from "./print-literals.ts";
import { MEMBER_BASE, precedenceOf } from "./print-precedence.ts";
import { MoteKinds } from "./mote-kinds.ts";
import { Writer } from "./print-writer.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { Facts } from "./mote-kinds.ts";
import type { Language, Slot } from "./print-precedence.ts";
import type {
  AgentLayer,
  Constant,
  Coupling,
  DeclarationKind,
  Field,
  Kind,
  Layer,
  Metric,
  MotesDocument,
  Parameter,
  Projection,
  Routine,
  Rule,
  Setup,
  Space,
  TierView,
} from "./schema.ts";
import type {
  Expression,
  ExpressionKind,
  ExpressionNode,
  Statement,
  StatementKind,
  StatementNode,
} from "./schema-nodes.ts";
import type { Trivia } from "./schema-primitives.ts";

/** What each kind of declaration is printed from: the document for the model, and the node of the kind otherwise. */
export interface DeclarationNodes {
  readonly agentLayer: AgentLayer;
  readonly constant: Constant;
  readonly coupling: Coupling;
  readonly field: Field;
  readonly kind: Kind;
  readonly layer: Layer;
  readonly metric: Metric;
  readonly model: MotesDocument;
  readonly parameter: Parameter;
  readonly projection: Projection;
  readonly routine: Routine;
  readonly rule: Rule;
  readonly setup: Setup;
  readonly space: Space;
  readonly tier: TierView & { readonly id: string };
}

/** How one language prints each kind of expression: one entry per kind the schema defines. */
export type ExpressionTable = {
  readonly [K in Exclude<ExpressionKind, "number">]: (
    node: ExpressionNode<K>,
    p: Printer,
    path: DocumentPath,
  ) => void;
};

/** How one language prints each kind of statement. An entry writes the statement without its final line break. */
export type StatementTable = {
  readonly [K in StatementKind]: (node: StatementNode<K>, p: Printer, path: DocumentPath) => void;
};

/** How one language prints each kind of declaration. An entry writes the declaration without its final line break; a `field` entry writes the field's constructor inline. */
export type DeclarationTable = {
  readonly [K in DeclarationKind]: (
    node: DeclarationNodes[K],
    p: Printer,
    path: DocumentPath,
  ) => void;
};

/** Everything that differs between the languages, as data and tables. */
export interface Dialect {
  /** What starts a line comment. */
  readonly comment: string;
  /** The declarations. */
  readonly declarations: DeclarationTable;
  /** The last line: the program's `build`, which is what a caller runs. */
  readonly footer: (model: string) => string;
  /** The expressions. */
  readonly expressions: ExpressionTable;
  /** The space between a statement and the comment after it on its line. */
  readonly gap: string;
  /** The import of the model API, as lines of text. */
  readonly imports: (names: readonly string[], specifier: string) => readonly string[];
  /** The text of one level of indentation. */
  readonly indent: string;
  /** The module the model API is imported from when the caller names none. */
  readonly module: string;
  /** The language. */
  readonly language: Language;
  /** The statements. */
  readonly statements: StatementTable;
}

/** The names the program gives what the document does not name. */
export interface ProgramNames {
  /** The names of the functions Python declares, by `setup`, by `rule:` and the rule's name and by `metric:` and the metric's id. */
  readonly functions: ReadonlyMap<string, string>;
  /** The variable the model is bound to. */
  readonly model: string;
}

/** The tags of the expressions that draw from the random stream, or call a reporter, which may. */
const DRAWING: ReadonlySet<string> = new Set(["below", "call", "chance", "pick", "random"]);

/**
 * Whether an expression (or any part of a document) may draw from the random stream, so that a program that wrote it twice could draw twice. A call may, whatever its reporter does, so that a parser can tell from the call alone.
 * @param value - The expression.
 * @returns True when a draw or a call is anywhere inside it.
 */
export function mayDraw(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(mayDraw);
  }
  if (typeof value === "object" && value !== null) {
    const tag: unknown = Reflect.get(value, "k");

    return (
      (typeof tag === "string" && DRAWING.has(tag)) ||
      Reflect.ownKeys(value).some((key) => mayDraw(Reflect.get(value, key)))
    );
  }

  return false;
}

/** What a local that starts as an empty list is annotated with in each language: its elements cannot be read from the value, so the type is written. */
export const EMPTY_LIST_TYPE = { python: "list[float]", typescript: "number[]" } as const;

/**
 * Whether an expression is an empty list of numbers, the one value whose type a language cannot read from the value.
 * @param node - The expression.
 * @returns True for a list with no items, or a choice between two such lists.
 */
export function isEmptyList(node: Expression): boolean {
  if (typeof node === "number") {
    return false;
  }
  if (node.k === "numbers") {
    return node.items.length === 0;
  }

  return node.k === "cond" && isEmptyList(node.then) && isEmptyList(node.otherwise);
}

/**
 * The state of one print: the writer, the names, the API members used and the kinds of the locals in scope. The language's tables call its methods to print children, so the tables hold only what differs between languages.
 */
export class Printer {
  /** The writer. */
  public readonly writer: Writer;

  /** The language. */
  public readonly language: Language;

  /** The TypeScript names of the API members the program uses. */
  public readonly used = new Set<string>();

  /** What the program says of the document. */
  public readonly facts: Facts;

  /** The name the program gives the model it declares. */
  public readonly modelVariable: string;

  /** The names Python gives the functions of the setup, of each rule and of each metric with a body, by `setup`, `rule:` and the rule's name, and `metric:` and the metric's id. */
  public readonly functions: ReadonlyMap<string, string>;

  readonly #dialect: Dialect;

  readonly #kinds: MoteKinds;

  #receiver: string;

  #temporaries = 0;

  public constructor(dialect: Dialect, facts: Facts, names: ProgramNames) {
    this.#dialect = dialect;
    this.modelVariable = names.model;
    this.functions = names.functions;
    this.language = dialect.language;
    this.facts = facts;
    this.#kinds = new MoteKinds(facts);
    this.#receiver = names.model;
    this.writer = new Writer(dialect.indent, dialect.comment, dialect.gap);
  }

  /** The variable a space, a kind, a setup and a rule are declared on: the model's, or a tier's within `onTier`. */
  public get receiver(): string {
    return this.#receiver;
  }

  /** The patches kind of the tier being printed: the patch under a mote is of it. */
  public get patch(): Kind | undefined {
    return this.#kinds.patch;
  }

  /**
   * Prints the members of a tier, declared on the tier's variable.
   * @param variable - The tier's variable.
   * @param patch - The tier's patches kind.
   * @param run - What to print.
   */
  public onTier(variable: string, patch: Kind | undefined, run: () => void): void {
    const outer = this.#receiver;
    this.#receiver = variable;
    this.#kinds.inTier(patch, run);
    this.#receiver = outer;
  }

  /**
   * An API member's name in this language, recorded as one the program imports.
   * @param name - The member's TypeScript name.
   * @returns The name in this language.
   */
  public api(name: string): string {
    this.used.add(name);

    return spell(name, this.language);
  }

  /**
   * A member that is read from an object, which needs no import.
   * @param name - The member's TypeScript name.
   * @returns The name in this language.
   */
  public member(name: string): string {
    return spell(name, this.language);
  }

  /**
   * The name a user's identifier prints as.
   * @param name - The identifier.
   * @returns The name.
   */
  public name(name: string): string {
    return renameIdentifier(name);
  }

  /**
   * A reference to a field, as the API's layers, sums and writes take it.
   * @param kind - The kind's id.
   * @param field - The field's id.
   * @returns The text, `kind.field`.
   */
  public fieldRef(kind: string, field: string): string {
    return `${this.name(kind)}.${field}`;
  }

  /**
   * A string literal.
   * @param text - The text.
   * @returns The literal.
   */
  public string(text: string): string {
    return stringLiteral(text);
  }

  /**
   * A new local for a value a statement needs twice, which no name in the document can equal because it starts with an underscore.
   * @param base - What it holds, for the reader.
   * @returns The name.
   */
  public temporary(base: string): string {
    this.#temporaries += 1;

    return `_${base}${String(this.#temporaries)}`;
  }

  /**
   * Prints an expression, parenthesised when its slot demands.
   * @param node - The expression.
   * @param path - Its path in the document.
   * @param slot - What the place it stands in demands.
   */
  public expression(node: Expression, path: DocumentPath, slot: Slot): void {
    const wrap =
      precedenceOf(node, this.language) < slot.min ||
      (typeof node === "object" && node.k === slot.avoid);
    const w = this.writer;
    if (wrap) {
      w.write("(");
    }
    w.node(path, () => {
      if (typeof node === "number") {
        w.write(expressionNumber(node, this.language));
      } else {
        this.#print(node.k, node, path);
      }
    });
    if (wrap) {
      w.write(")");
    }
  }

  /**
   * Prints an expression a member or a call is read from.
   * @param node - The expression.
   * @param path - Its path in the document.
   */
  public base(node: Expression, path: DocumentPath): void {
    this.expression(node, path, MEMBER_BASE);
  }

  /**
   * Prints the statements of a body, each on its own line, in a scope of their own.
   * @param statements - The statements.
   * @param path - The path of the array holding them.
   */
  public statements(statements: readonly Statement[], path: DocumentPath): void {
    this.scoped(() => {
      statements.forEach((step, index) => {
        this.statement(step, [...path, index]);
      });
    });
  }

  /**
   * Prints a statement with its trivia: blank lines and comments above, a comment after on its first line.
   * @param node - The statement.
   * @param path - Its path.
   */
  public statement(node: Statement, path: DocumentPath): void {
    this.trivia(node.trivia, path, () => {
      this.#printStatement(node.k, node, path);
    });
  }

  /**
   * Prints something with the blank lines and comments the document keeps beside it, and ends its line.
   * @param trivia - What the document keeps.
   * @param path - The path of the thing.
   * @param print - Prints the thing, without the line break after it.
   */
  public trivia(trivia: Trivia | undefined, path: DocumentPath, print: () => void): void {
    const w = this.writer;
    w.blank(trivia?.b ?? 0);
    trivia?.c?.forEach((line, index) => {
      w.commentLine(line, [...path, "trivia", "c", index]);
    });
    if (trivia?.t !== undefined) {
      w.trailing(trivia.t, [...path, "trivia", "t"]);
    }
    w.node(path, print);
    w.newline();
  }

  /**
   * Runs a callback in a scope of locals of its own.
   * @param run - What to print.
   */
  public scoped(run: () => void): void {
    this.#kinds.scoped(run);
  }

  /**
   * Prints in a rule: the visited mote has the rule's kind.
   * @param kind - The kind the rule visits.
   * @param run - What to print.
   */
  public visiting(kind: string, run: () => void): void {
    this.#kinds.visiting(kind, run);
  }

  /**
   * Records what a local holds.
   * @param name - The local's name.
   * @param kind - The kind of mote or list it holds, or `undefined` for a number or a position.
   */
  public bind(name: string, kind: string | undefined): void {
    this.#kinds.bind(name, kind);
  }

  /**
   * The kind of the motes an expression gives, whether one mote or a list of them.
   * @param node - The expression.
   * @returns The kind's id, or `undefined` for a number, a position or a condition.
   */
  public moteKind(node: Expression): string | undefined {
    return this.#kinds.moteKind(node);
  }

  /**
   * The kind of the motes an expression gives, for a block that needs one.
   * @param node - The expression.
   * @returns The kind's id.
   * @throws Error when the expression gives no motes, which a validated document never has here.
   */
  public requireKind(node: Expression): string {
    return this.#kinds.requireKind(node);
  }

  #print<K extends Exclude<ExpressionKind, "number">>(
    kind: K,
    node: ExpressionNode<K>,
    path: DocumentPath,
  ): void {
    this.#dialect.expressions[kind](node, this, path);
  }

  #printStatement<K extends StatementKind>(
    kind: K,
    node: StatementNode<K>,
    path: DocumentPath,
  ): void {
    this.#dialect.statements[kind](node, this, path);
  }
}
