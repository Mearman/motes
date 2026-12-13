import { renameIdentifier, spell } from "./print-api.ts";
import { expressionNumber, stringLiteral } from "./print-literals.ts";
import { MEMBER_BASE, precedenceOf } from "./print-precedence.ts";
import { Writer } from "./print-writer.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { Language, Slot } from "./print-precedence.ts";
import type {
  AgentLayer,
  DeclarationKind,
  Expression,
  ExpressionKind,
  ExpressionNode,
  Field,
  Kind,
  Layer,
  Metric,
  MotesDocument,
  Parameter,
  Rule,
  Setup,
  Space,
  Statement,
  StatementKind,
  StatementNode,
  Trivia,
} from "./schema.ts";

/** What each kind of declaration is printed from: the document for the model, and the node of the kind otherwise. */
export interface DeclarationNodes {
  readonly agentLayer: AgentLayer;
  readonly field: Field;
  readonly kind: Kind;
  readonly layer: Layer;
  readonly metric: Metric;
  readonly model: MotesDocument;
  readonly parameter: Parameter;
  readonly rule: Rule;
  readonly setup: Setup;
  readonly space: Space;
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
  /** The names of the functions Python declares, by `setup` and by `rule:` and the rule's name. */
  readonly functions: ReadonlyMap<string, string>;
  /** The variable the model is bound to. */
  readonly model: string;
}

/** What a printer knows of the document it prints. */
export interface Facts {
  /** The kinds by name. */
  readonly kinds: ReadonlyMap<string, Kind>;
  /** The patches kind, when the document has one. */
  readonly patch: Kind | undefined;
}

/** The kind of mote or list each local holds, in the blocks around the one being printed. */
class Scope {
  readonly #kinds = new Map<string, string | undefined>();

  readonly #parent: Scope | undefined;

  public constructor(parent: Scope | undefined) {
    this.#parent = parent;
  }

  public bind(name: string, kind: string | undefined): void {
    this.#kinds.set(name, kind);
  }

  public lookup(name: string): string | undefined {
    return this.#kinds.has(name) ? this.#kinds.get(name) : this.#parent?.lookup(name);
  }
}

/** The tags of the expressions that draw from the random stream. */
const DRAWING: ReadonlySet<string> = new Set(["below", "chance", "pick", "random"]);

/**
 * Whether an expression (or any part of a document) draws from the random stream, so that printing it twice would draw twice.
 * @param value - The expression.
 * @returns True when a draw is anywhere inside it.
 */
export function draws(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(draws);
  }
  if (typeof value === "object" && value !== null) {
    const tag: unknown = Reflect.get(value, "k");

    return (
      (typeof tag === "string" && DRAWING.has(tag)) ||
      Reflect.ownKeys(value).some((key) => draws(Reflect.get(value, key)))
    );
  }

  return false;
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

  /** The names Python gives the functions of the setup and of each rule, by `setup` and by `rule:` and the rule's name. */
  public readonly functions: ReadonlyMap<string, string>;

  readonly #dialect: Dialect;

  #scope = new Scope(undefined);

  #visited: string | undefined;

  #temporaries = 0;

  public constructor(dialect: Dialect, facts: Facts, names: ProgramNames) {
    this.#dialect = dialect;
    this.modelVariable = names.model;
    this.functions = names.functions;
    this.language = dialect.language;
    this.facts = facts;
    this.writer = new Writer(dialect.indent, dialect.comment, dialect.gap);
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
    const outer = this.#scope;
    this.#scope = new Scope(outer);
    run();
    this.#scope = outer;
  }

  /**
   * Prints in a rule: the visited mote has the rule's kind.
   * @param kind - The kind the rule visits.
   * @param run - What to print.
   */
  public visiting(kind: string, run: () => void): void {
    this.#visited = kind;
    this.scoped(run);
    this.#visited = undefined;
  }

  /**
   * Records what a local holds.
   * @param name - The local's name.
   * @param kind - The kind of mote or list it holds, or `undefined` for a number or a position.
   */
  public bind(name: string, kind: string | undefined): void {
    this.#scope.bind(name, kind);
  }

  /**
   * The kind of the motes an expression gives, whether one mote or a list of them.
   * @param node - The expression.
   * @returns The kind's id, or `undefined` for a number, a position or a condition.
   */
  public moteKind(node: Expression): string | undefined {
    if (typeof node === "number") {
      return undefined;
    }
    if (node.k === "me") {
      return this.#visited;
    }
    if (node.k === "local") {
      return this.#scope.lookup(node.name);
    }
    if (node.k === "pick" || node.k === "best") {
      return this.moteKind(node.list);
    }
    if (node.k === "neighbours" || node.k === "within") {
      return this.moteKind(node.of);
    }
    if (node.k === "firstOccupant" || node.k === "occupants" || node.k === "all") {
      return node.kind;
    }
    if (node.k === "cell") {
      return this.facts.patch?.id;
    }

    return node.k === "cond" ? this.moteKind(node.then) : undefined;
  }

  /**
   * The kind of the motes an expression gives, for a block that needs one.
   * @param node - The expression.
   * @returns The kind's id.
   * @throws Error when the expression gives no motes, which a validated document never has here.
   */
  public requireKind(node: Expression): string {
    const kind = this.moteKind(node);
    if (kind === undefined) {
      throw new Error("the document holds a block that needs motes where there are none");
    }

    return kind;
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
