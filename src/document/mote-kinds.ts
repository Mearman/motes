import type { Kind } from "./schema.ts";
import type { Expression } from "./schema-nodes.ts";

/** What printing or parsing a document needs to know of the document: its kinds. */
export interface Facts {
  /** The kinds by name. */
  readonly kinds: ReadonlyMap<string, Kind>;
  /** The patches kind, when the document has one. */
  readonly patch: Kind | undefined;
  /** The kind of the mote or the list of motes a reporter gives, by the reporter's id: `undefined` for one that gives neither. */
  readonly resultKind: (reporter: string) => string | undefined;
}

/** The kind of mote or list each local holds, in the blocks around the one being printed or parsed. */
class Scope {
  readonly #kinds = new Map<string, string | undefined>();

  readonly #parent: Scope | undefined;

  public constructor(parent: Scope | undefined) {
    this.#parent = parent;
  }

  public bind(name: string, kind: string | undefined): void {
    this.#kinds.set(name, kind);
  }

  public declared(name: string): boolean {
    return this.#kinds.has(name) || (this.#parent?.declared(name) ?? false);
  }

  public lookup(name: string): string | undefined {
    return this.#kinds.has(name) ? this.#kinds.get(name) : this.#parent?.lookup(name);
  }
}

/**
 * The kinds of the motes the locals and expressions of a rule hold: the one rule both the printers and the parsers read a block's types by, so a field written through a mote is named by the kind that mote has.
 */
export class MoteKinds {
  readonly #facts: Facts;

  #scope = new Scope(undefined);

  #visited: string | undefined;

  /** The tier being printed or parsed, within `inTier`, whose patches kind replaces the document's. */
  #tier: { readonly patch: Kind | undefined } | undefined;

  /**
   * Starts with no locals and no visited mote.
   * @param facts - The kinds of the document.
   */
  public constructor(facts: Facts) {
    this.#facts = facts;
  }

  /** The patches kind of the tier being printed or parsed: the document's, or a tier's within `inTier`. */
  public get patch(): Kind | undefined {
    return this.#tier === undefined ? this.#facts.patch : this.#tier.patch;
  }

  /**
   * Runs a callback in a tier, whose patches kind the patch under a mote is of.
   * @param patch - The tier's patches kind.
   * @param run - What to do.
   */
  public inTier(patch: Kind | undefined, run: () => void): void {
    const outer = this.#tier;
    this.#tier = { patch };
    run();
    this.#tier = outer;
  }

  /**
   * Runs a callback in a scope of locals of its own.
   * @param run - What to do.
   */
  public scoped(run: () => void): void {
    const outer = this.#scope;
    this.#scope = new Scope(outer);
    run();
    this.#scope = outer;
  }

  /**
   * Runs a callback in a rule: the visited mote has the rule's kind.
   * @param kind - The kind the rule visits.
   * @param run - What to do.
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
   * Whether a local is declared in this scope or an enclosing one.
   * @param name - The local's name.
   * @returns True when it is.
   */
  public declared(name: string): boolean {
    return this.#scope.declared(name);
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
    if (
      node.k === "pick" ||
      node.k === "best" ||
      node.k === "item" ||
      node.k === "take" ||
      node.k === "minus"
    ) {
      return this.moteKind(node.list);
    }
    if (node.k === "neighbours" || node.k === "within") {
      return this.moteKind(node.of);
    }
    if (
      node.k === "firstOccupant" ||
      node.k === "occupants" ||
      node.k === "all" ||
      node.k === "byCell" ||
      node.k === "motes" ||
      node.k === "moteAt" ||
      node.k === "near"
    ) {
      return node.kind;
    }
    if (node.k === "cell") {
      return this.patch?.id;
    }
    if (node.k === "call") {
      return this.#facts.resultKind(node.name);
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
}
