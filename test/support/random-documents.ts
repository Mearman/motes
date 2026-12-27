import { createRng } from "@mearman/motes-wasm";
import {
  BINARY_MATH,
  MATH_FUNCTIONS,
  MAX_SALT,
  PALETTES,
  checkDocument,
} from "../../src/document/index.ts";
import type { Rng } from "@mearman/motes-wasm";
import type {
  Constant,
  Expression,
  Field,
  Kind,
  MotesDocument,
  Parameter,
  Statement,
  Trivia,
} from "../../src/document/index.ts";

/** How likely each optional part of a generated document is, as a probability. Named so a seeded run's shape is readable and tuned in one place. */
const ODDS = {
  agentKind: 0.6,
  blankBefore: 0.3,
  coinFlip: 0.5,
  commentAbove: 0.3,
  commentAfter: 0.3,
  conservedField: 0.2,
  elseBranch: 0.5,
  kindTrivia: 0.3,
  metricTrivia: 0.4,
  otherMote: 0.5,
  rewriteAsChange: 0.4,
  spawnField: 0.5,
  title: 0.5,
} as const;

/** The most statements one body holds, the deepest nesting of blocks and expressions and the number of clauses and fields drawn: bounds on the work of one generated document, which keep a seeded run small. */
const BOUNDS = {
  blankLines: 2,
  body: 4,
  clauses: 2,
  commentLines: 2,
  depth: 3,
  loopCount: 4,
  salt: MAX_SALT,
} as const;

/** The numbers a generated expression holds: whole, fractional, negative, tiny and huge, so every spelling of a number is read back. */
const NUMBER_POOL = {
  fraction: 0.25,
  half: 0.5,
  huge: 1e21,
  negativeFraction: -2.5,
  negativeOne: -1,
  one: 1,
  tenth: 0.1,
  tiny: 1e-7,
  two: 2,
  zero: 0,
} as const;
const NUMBERS: readonly number[] = Object.values(NUMBER_POOL);

const PARAMETER_NAMES = ["gain", "rate", "crowdDensity", "steps", "shape", "spread"] as const;
const FIELD_NAMES = ["alive", "heat", "energy", "age", "fuel", "mass"] as const;
const AGENT_FIELD_NAMES = ["energy", "age"] as const;
const COMMENT_WORDS = [
  "heat spreads",
  "counts the living",
  "a note",
  "uses the neighbours",
  "Lightning",
  "TODO: tune",
  "x = y",
  "with (parentheses) and [brackets]",
  "quotes \"double\" and 'single'",
  "unicode: café",
  "back\\slash",
  "#hash and //slash",
] as const;
const TEXT_LABELS = ["Alive", "Heat", "Ants", "Mass layer"] as const;
const COMPARISONS = ["!=", "<", "<=", "==", ">", ">="] as const;
const ARITHMETIC = ["*", "+", "-", "/"] as const;
const SIZE = { def: 8, max: 16, min: 4 } as const;
const REAL = { def: 0.5, max: 1, min: 0 } as const;
const BOUNDS_OF_UNIT: [number, number] = [0, 1];
const AXIS_SIZE = 8;

/** The greatest period a drawn rule may have, in ticks. */
const MAX_PERIOD = 8;

/** What a computed second axis adds to the first, which is the parameter. */
const COMPUTED_SIZE_EXTRA = 2;
const CONSERVED_EXPONENT = -20;
const AGENT_CLASS = 1;
const I32_INITS = { negative: -5, positive: 3, zero: 0 } as const;
const NEIGHBOURHOODS = ["moore", "von-neumann"] as const;
const U8_INIT_BOUND = 4;

/** A mote or list a local holds, with its kind. */
interface Held {
  readonly kind: string;
  readonly name: string;
}

/** What a rule's blocks can name at a point. */
interface Scope {
  /** The numbers that are read and never assigned: the variables of loops. */
  readonly fixed: readonly string[];
  readonly lists: readonly Held[];
  readonly motes: readonly Held[];
  /** The numbers a block may assign. */
  readonly numbers: readonly string[];
  /** Whether only what a metric may read is allowed. */
  readonly reporter: boolean;
  /** The kind the rule visits, or `undefined` outside a rule. */
  readonly visited: Kind | undefined;
}

const EMPTY: Scope = {
  fixed: [],
  lists: [],
  motes: [],
  numbers: [],
  reporter: false,
  visited: undefined,
};

/** The rule a body belongs to: the kind it visits and whether it runs one mote at a time. */
interface Visit {
  readonly kind: Kind;
  readonly sequential: boolean;
}

/** A scope after a statement, and the statement. */
interface Made {
  readonly scope: Scope;
  readonly statement: Statement;
}

/** Where a body is: its rule (none for the setup), what it can name and how deep it is nested. */
interface Place {
  readonly depth: number;
  readonly rule: Visit | undefined;
  readonly scope: Scope;
}

/** Whether a write is a change in disguise, which the validator refuses. */
function disguised(field: string, target: Expression, value: Expression): boolean {
  return (
    typeof value === "object" &&
    value.k === "arith" &&
    value.op === "+" &&
    typeof value.a === "object" &&
    value.a.k === "of" &&
    value.a.field === field &&
    JSON.stringify(value.a.mote) === JSON.stringify(target)
  );
}

/** Draws pieces of a document from the engine's own random generator, so a seed names one document on every platform. */
class Draw {
  readonly #rng: Rng;

  #locals = 0;

  public constructor(seed: number) {
    this.#rng = createRng(seed);
  }

  public int(bound: number): number {
    return this.#rng.nextInt(bound);
  }

  public chance(p: number): boolean {
    return this.#rng.nextFloat() < p;
  }

  public pick<T>(items: readonly T[]): T {
    const found = items[this.int(items.length)];
    if (found === undefined) {
      throw new Error("nothing to pick from");
    }

    return found;
  }

  public local(): string {
    this.#locals += 1;

    return `v${String(this.#locals)}`;
  }

  public trivia(): Trivia | undefined {
    const trivia: { b?: number; c?: string[]; t?: string } = {};
    if (this.chance(ODDS.blankBefore)) {
      trivia.b = 1 + this.int(BOUNDS.blankLines);
    }
    if (this.chance(ODDS.commentAbove)) {
      trivia.c = Array.from({ length: 1 + this.int(BOUNDS.commentLines) }, () =>
        this.pick(COMMENT_WORDS),
      );
    }
    if (this.chance(ODDS.commentAfter)) {
      trivia.t = this.pick(COMMENT_WORDS);
    }

    return Object.keys(trivia).length === 0 ? undefined : trivia;
  }
}

function fieldsOf(kind: Kind, writable: boolean): readonly Field[] {
  return kind.fields.filter((field) => !writable || field.t !== "conserved");
}

/** Whether a block can list every mote of a kind: a rule never lists the agents of one. */
function listed(kind: Kind, scope: Scope): boolean {
  return kind.patch || scope.visited === undefined;
}

/** The kinds of the document being drawn. */
interface Kinds {
  readonly agent: Kind | undefined;
  readonly patch: Kind;
}

/**
 * Constants of each form: a number, another constant and arithmetic over one.
 * @param d - The draw.
 * @returns The constants, each after those it reads.
 */
function constantsOf(d: Draw): readonly Constant[] {
  const trivia = d.trivia();
  const fixed: Constant = { e: d.pick(NUMBERS), id: "fixed_one" };

  return [
    trivia === undefined ? fixed : { ...fixed, trivia },
    { e: { k: "const", name: "fixed_one" }, id: "fixed_same" },
    {
      e: { a: { k: "const", name: "fixed_same" }, b: d.pick(NUMBERS), k: "arith", op: "+" },
      id: "fixed_sum",
    },
  ];
}

/**
 * Reporters that give a mote of a kind and a list of them, each from the other.
 * @param kind - The patches kind.
 * @returns The reporters, `first_of` a list and those `around` a patch.
 */
function patchReporters(kind: Kind): MotesDocument["routines"] {
  return [
    {
      body: [],
      e: { index: 0, k: "item", list: { k: "local", name: "plots" } },
      gives: { kind: kind.id, t: "mote" },
      id: "first_of",
      params: [{ kind: kind.id, name: "plots", t: "motes" }],
      t: "reporter",
    },
    {
      body: [],
      e: { k: "neighbours", of: { k: "local", name: "plot" } },
      gives: { kind: kind.id, t: "motes" },
      id: "around",
      params: [{ kind: kind.id, name: "plot", t: "mote" }],
      t: "reporter",
    },
  ];
}

/** The kinds and parameters a document's blocks refer to, and the blocks drawn from them. */
class Blocks {
  readonly #agent: Kind | undefined;

  readonly #draw: Draw;

  readonly #numeric: readonly Parameter[];

  readonly #patch: Kind;

  /** The text each choice parameter with text choices can be compared with: the parameter and one of its texts to draw from. */
  readonly #texts: readonly { readonly id: string; readonly texts: readonly string[] }[];

  readonly #constants: readonly Constant[];

  /** Whether the document has the reporters of {@link patchReporters}, which a mote or a list may come from. */
  readonly #reporters: boolean;

  public constructor(
    draw: Draw,
    kindsOf: Kinds,
    params: readonly Parameter[],
    declared: Readonly<{ constants: readonly Constant[]; reporters: boolean }>,
  ) {
    this.#draw = draw;
    this.#constants = declared.constants;
    this.#reporters = declared.reporters;
    this.#texts = params.flatMap((parameter) =>
      parameter.t === "choice"
        ? [
            {
              id: parameter.id,
              texts: parameter.choices.filter((choice) => typeof choice === "string"),
            },
          ]
        : [],
    );
    this.#agent = kindsOf.agent;
    this.#patch = kindsOf.patch;
    this.#numeric = params.filter((parameter) => parameter.t !== "choice");
  }

  /** A mote of a kind. */
  public mote(kind: Kind, scope: Scope, depth: number): Expression {
    const held = scope.motes.filter((entry) => entry.kind === kind.id);
    const forms: (() => Expression)[] = [
      () => ({
        k: "pick",
        list: listed(kind, scope)
          ? { k: "all", kind: kind.id }
          : { at: this.mote(this.#patch, scope, 0), k: "occupants", kind: kind.id },
      }),
    ];
    if (depth > 0) {
      forms.push(() => ({ k: "pick", list: this.list(kind, scope, depth - 1) }));
      if (this.#reporters && kind.patch) {
        forms.push(() => ({
          args: [this.list(kind, scope, depth - 1)],
          k: "call",
          name: "first_of",
        }));
      }
    }
    if (held.length > 0) {
      forms.push(() => ({ k: "local", name: this.#draw.pick(held).name }));
    }
    if (scope.visited?.id === kind.id) {
      forms.push(
        () => ({ k: "me" }),
        () => ({ k: "me" }),
      );
    } else if (scope.visited !== undefined && !scope.visited.patch && kind.patch) {
      forms.push(() => ({ k: "cell", mote: { k: "me" } }));
    }

    return this.#draw.pick(forms)();
  }

  /** A list of the motes of a kind. */
  public list(kind: Kind, scope: Scope, depth: number): Expression {
    const held = scope.lists.filter((entry) => entry.kind === kind.id);
    const forms: (() => Expression)[] = listed(kind, scope)
      ? [() => ({ k: "all", kind: kind.id })]
      : [];
    if (held.length > 0) {
      forms.push(() => ({ k: "local", name: this.#draw.pick(held).name }));
    }
    if (kind.patch) {
      forms.push(
        () => ({
          k: "within",
          of: this.mote(this.#patch, scope, depth),
          radius: this.number(scope, 0),
        }),
        () => ({ k: "neighbours", of: this.mote(this.#patch, scope, depth) }),
      );
      if (this.#reporters) {
        forms.push(() => ({
          args: [this.mote(this.#patch, scope, depth)],
          k: "call",
          name: "around",
        }));
      }
    } else {
      forms.push(() => ({
        at: this.mote(this.#patch, scope, depth),
        k: "occupants",
        kind: kind.id,
      }));
    }

    return this.#draw.pick(forms)();
  }

  /** A number. */
  public number(scope: Scope, depth: number): Expression {
    const d = this.#draw;
    const leaves: (() => Expression)[] = [() => d.pick(NUMBERS), () => ({ k: "tick" })];
    if (scope.visited === undefined) {
      leaves.push(
        () => ({ k: "count", kind: (this.#agent ?? this.#patch).id }),
        () => ({ field: d.pick(this.#patch.fields).id, k: "total", kind: this.#patch.id }),
      );
    }
    if (this.#numeric.length > 0) {
      leaves.push(() => ({ k: "param", name: d.pick(this.#numeric).id }));
    }
    if (this.#constants.length > 0) {
      leaves.push(() => ({ k: "const", name: d.pick(this.#constants).id }));
    }
    if (!scope.reporter) {
      leaves.push(() => ({ k: "random" }));
      const readable = [...scope.numbers, ...scope.fixed];
      if (readable.length > 0) {
        leaves.push(() => ({ k: "local", name: d.pick(readable) }));
      }
    }
    if (depth <= 0) {
      return d.pick(leaves)();
    }
    const below = depth - 1;
    const forms: (() => Expression)[] = [
      ...leaves,
      () => ({
        a: this.number(scope, below),
        b: this.number(scope, below),
        k: "arith",
        op: d.pick(ARITHMETIC),
      }),
      () => ({ a: this.number(scope, below), b: this.number(scope, below), k: "rem" }),
      () => ({
        k: "cond",
        otherwise: this.number(scope, below),
        then: this.number(scope, below),
        when: this.condition(scope, below),
      }),
      () => {
        const fn = d.pick(MATH_FUNCTIONS);
        const x = this.number(scope, below);

        return BINARY_MATH.includes(fn)
          ? { fn, k: "math", x, y: this.number(scope, below) }
          : { fn, k: "math", x };
      },
    ];
    if (!scope.reporter) {
      forms.push(
        () => ({ k: "below", n: this.number(scope, below) }),
        () => ({
          field: d.pick(fieldsOf(this.#patch, false)).id,
          k: "of",
          mote: this.mote(this.#patch, scope, below),
        }),
        () => ({
          field: d.pick(this.#patch.fields).id,
          k: "sum",
          kind: this.#patch.id,
          list: this.list(this.#patch, scope, below),
        }),
        () => ({
          field: d.pick(this.#patch.fields).id,
          k: "countWhere",
          kind: this.#patch.id,
          list: this.list(this.#patch, scope, below),
          value: this.number(scope, below),
        }),
      );
    }

    return d.pick(forms)();
  }

  /** A condition. */
  public condition(scope: Scope, depth: number): Expression {
    const d = this.#draw;
    const leaves: (() => Expression)[] = [() => ({ k: "true" }), () => ({ k: "false" })];
    if (!scope.reporter) {
      leaves.push(() => ({ k: "chance", p: this.number(scope, 0) }));
    }
    if (this.#texts.length > 0) {
      leaves.push(() => {
        const parameter = d.pick(this.#texts);

        return { is: d.pick(parameter.texts), k: "choice", param: parameter.id };
      });
    }
    if (depth <= 0) {
      return d.pick(leaves)();
    }
    const below = depth - 1;

    return d.pick<() => Expression>([
      ...leaves,
      () => ({
        a: this.number(scope, below),
        b: this.number(scope, below),
        k: "cmp",
        op: d.pick(COMPARISONS),
      }),
      () => ({ a: this.condition(scope, below), b: this.condition(scope, below), k: "and" }),
      () => ({ a: this.condition(scope, below), b: this.condition(scope, below), k: "or" }),
      () => ({ a: this.condition(scope, below), k: "not" }),
    ])();
  }

  /** A position, or a patch standing for its centre. */
  public place(scope: Scope): Expression {
    return this.#draw.chance(ODDS.coinFlip)
      ? { coords: [this.number(scope, 1), this.number(scope, 1)], k: "pos" }
      : this.mote(this.#patch, scope, 1);
  }

  /** The statements of a body, with the comments and blank lines beside them. */
  public body(place: Place): Statement[] {
    const d = this.#draw;
    const found: Statement[] = [];
    let { scope } = place;
    for (let index = d.int(BOUNDS.body + 1); index > 0; index -= 1) {
      const made = this.statement({ ...place, scope });
      scope = made.scope;
      const trivia = made.statement.k === "comment" ? this.#blankOnly() : d.trivia();
      found.push(trivia === undefined ? made.statement : { ...made.statement, trivia });
    }

    return separated(found);
  }

  /** One statement, and the scope after it. */
  public statement(place: Place): Made {
    const d = this.#draw;
    const { depth, rule, scope } = place;
    const same = (made: Statement): Made => ({ scope, statement: made });
    const forms: (() => Made)[] = [
      () => same({ k: "comment", text: d.pick(COMMENT_WORDS) }),
      () => {
        const name = d.local();

        return {
          scope: { ...scope, numbers: [...scope.numbers, name] },
          statement: { k: "let", name, value: this.number(scope, BOUNDS.depth - depth) },
        };
      },
    ];
    if (!scope.reporter) {
      forms.push(() => {
        const kind = d.pick([this.#patch, ...(this.#agent === undefined ? [] : [this.#agent])]);
        const name = d.local();

        return {
          scope: { ...scope, lists: [...scope.lists, { kind: kind.id, name }] },
          statement: { k: "let", name, value: { k: "motes", kind: kind.id } },
        };
      });
    }
    if (!scope.reporter && scope.lists.length > 0) {
      forms.push(() => {
        const held = d.pick(scope.lists);
        const kind = held.kind === this.#patch.id ? this.#patch : (this.#agent ?? this.#patch);

        return same({ k: "append", name: held.name, value: this.mote(kind, scope, 1) });
      });
    }
    if (scope.numbers.length > 0) {
      forms.push(
        () => same({ k: "assign", name: d.pick(scope.numbers), value: this.number(scope, 1) }),
        () => same({ k: "bump", name: d.pick(scope.numbers), value: this.number(scope, 1) }),
      );
    }
    if (rule !== undefined) {
      forms.push(
        () => this.#write(place, rule),
        () => this.#transfer(place, rule),
        () => same({ k: "penDown", mote: { k: "me" } }),
        () => same({ k: "penUp", mote: { k: "me" } }),
        () => same({ colour: this.number(scope, 1), k: "penColour", mote: { k: "me" } }),
        () => same({ k: "penWidth", mote: { k: "me" }, width: this.number(scope, 1) }),
        () => same({ k: "clearDrawing", mote: { k: "me" } }),
      );
      if (!rule.kind.patch) {
        forms.push(
          () => same({ k: "move", to: this.place(scope) }),
          () => same({ k: "die", mote: { k: "me" } }),
        );
      }
    }
    const agent = this.#agent;
    if (agent !== undefined) {
      forms.push(() =>
        same({
          at: this.place(scope),
          fields: agent.fields
            .filter(() => d.chance(ODDS.spawnField))
            .map((field) => ({ field: field.id, value: this.number(scope, 1) })),
          k: "spawn",
          kind: agent.id,
        }),
      );
    }
    if (depth > 0) {
      forms.push(
        () => same(this.#conditional(place)),
        () => same(this.#repeat(place)),
      );
      if (rule !== undefined) {
        forms.push(() => same(this.#each(place, rule)));
      }
    }

    return d.pick(forms)();
  }

  #blankOnly(): Trivia | undefined {
    return this.#draw.chance(ODDS.coinFlip)
      ? { b: 1 + this.#draw.int(BOUNDS.blankLines) }
      : undefined;
  }

  #write(place: Place, rule: Visit): Made {
    const d = this.#draw;
    const { depth, scope } = place;
    const targets = rule.sequential && !rule.kind.patch ? [rule.kind, this.#patch] : [rule.kind];
    const kind = d.pick(targets);
    const field = d.pick(fieldsOf(kind, true)).id;
    const target: Expression =
      kind === rule.kind && (!rule.sequential || d.chance(ODDS.otherMote))
        ? { k: "me" }
        : this.mote(kind, scope, rule.sequential ? 1 : 0);
    const value = this.number(scope, BOUNDS.depth - depth);
    if (d.chance(ODDS.rewriteAsChange) || disguised(field, target, value)) {
      return { scope, statement: { field, k: "change", mote: target, value } };
    }

    return { scope, statement: { field, k: "set", mote: target, value } };
  }

  #transfer(place: Place, rule: Visit): Made {
    const { scope } = place;
    const conserved = this.#patch.fields.find((field) => field.t === "conserved");
    if (conserved === undefined || rule.kind !== this.#patch) {
      return this.#write(place, rule);
    }

    return {
      scope,
      statement: {
        amount: this.number(scope, 1),
        field: conserved.id,
        from: { k: "me" },
        k: "transfer",
        kind: this.#patch.id,
        to: this.mote(this.#patch, scope, 1),
      },
    };
  }

  #conditional(place: Place): Statement {
    const d = this.#draw;
    const inner = { ...place, depth: place.depth - 1 };

    return {
      clauses: Array.from({ length: 1 + d.int(BOUNDS.clauses) }, () => ({
        body: this.body(inner),
        when: this.condition(place.scope, 1),
      })),
      k: "if",
      otherwise: d.chance(ODDS.elseBranch) ? this.body(inner) : [],
    };
  }

  #repeat(place: Place): Statement {
    const name = this.#draw.local();

    return {
      body: this.body({
        ...place,
        depth: place.depth - 1,
        scope: { ...place.scope, fixed: [...place.scope.fixed, name] },
      }),
      count: this.#draw.int(BOUNDS.loopCount),
      k: "repeat",
      var: name,
    };
  }

  #each(place: Place, rule: Visit): Statement {
    const kind = rule.kind.patch ? this.#patch : (this.#agent ?? this.#patch);
    const name = this.#draw.local();
    const source = this.list(kind, place.scope, 1);

    return {
      body: this.body({
        ...place,
        depth: place.depth - 1,
        scope: { ...place.scope, motes: [...place.scope.motes, { kind: kind.id, name }] },
      }),
      k: "each",
      list: source,
      var: name,
    };
  }
}

/** Puts a blank line before a block that directly follows a comment block, which is how the document keeps a comment block from reading as the next block's comment line. */
function separated(found: readonly Statement[]): Statement[] {
  return found.map((step, index) => {
    const before = found[index - 1];
    if (before?.k !== "comment" || step.k === "comment" || (step.trivia?.b ?? 0) > 0) {
      return step;
    }

    return { ...step, trivia: { ...step.trivia, b: 1 } };
  });
}

function parameters(d: Draw): Parameter[] {
  return PARAMETER_NAMES.filter(() => d.chance(ODDS.coinFlip)).map((id): Parameter => {
    const trivia = d.trivia();
    let parameter: Parameter;
    if (id === "shape") {
      parameter = { choices: ["moore", "von-neumann"], def: "moore", id, t: "choice" };
    } else if (d.chance(ODDS.coinFlip)) {
      parameter = { ...SIZE, id, t: "int" };
    } else {
      parameter = { ...REAL, id, t: "real", ...(d.chance(ODDS.coinFlip) ? { scale: "log" } : {}) };
    }

    return trivia === undefined ? parameter : { ...parameter, trivia };
  });
}

function fields(d: Draw, ids: readonly string[]): Field[] {
  return ids.map((id, index): Field => {
    const trivia = d.trivia();
    const plain: Field[] = [
      { id, init: d.int(U8_INIT_BOUND), t: "u8" },
      { id, init: d.pick(Object.values(I32_INITS)), t: "i32" },
      { id, init: d.pick(NUMBERS), t: "f64" },
    ];
    const field: Field =
      index > 0 && d.chance(ODDS.conservedField)
        ? { exp: CONSERVED_EXPONENT, id, init: 0, t: "conserved" }
        : d.pick(plain);

    return trivia === undefined ? field : { ...field, trivia };
  });
}

function space(d: Draw, params: readonly Parameter[]): MotesDocument["space"] {
  const size = params.find((parameter) => parameter.t === "int");
  const shape = params.find((parameter) => parameter.t === "choice");
  const axis: Expression = size === undefined ? AXIS_SIZE : { k: "param", name: size.id };
  const second: Expression =
    size !== undefined && d.chance(ODDS.coinFlip)
      ? { a: axis, b: COMPUTED_SIZE_EXTRA, k: "arith", op: "+" }
      : axis;
  const trivia = d.trivia();
  const fixed = d.chance(ODDS.coinFlip) ? "torus" : "bounded";
  const plain: MotesDocument["space"] = {
    edge:
      shape !== undefined && d.chance(ODDS.coinFlip)
        ? { is: d.pick(NEIGHBOURHOODS), k: "choice", param: shape.id }
        : fixed,
    nbr: shape === undefined ? d.pick(NEIGHBOURHOODS) : { k: "param", name: shape.id },
    sizes: [axis, second],
  };

  return trivia === undefined ? plain : { ...plain, trivia };
}

function kinds(d: Draw): Kinds {
  const names = FIELD_NAMES.filter(() => d.chance(ODDS.coinFlip));
  const patchTrivia = d.chance(ODDS.kindTrivia) ? d.trivia() : undefined;
  const patch: Kind = {
    fields: fields(d, names.length === 0 ? ["alive"] : names),
    id: "cell",
    patch: true,
    ...(patchTrivia === undefined ? {} : { trivia: patchTrivia }),
  };
  const owned = AGENT_FIELD_NAMES.filter(() => d.chance(ODDS.coinFlip));
  const agent: Kind | undefined = d.chance(ODDS.agentKind)
    ? { fields: fields(d, owned.length === 0 ? ["age"] : owned), id: "ant", patch: false }
    : undefined;

  return { agent, patch };
}

/**
 * A valid document drawn from a seed: parameters, a space, a patches kind and often an agents kind, a setup, rules, metrics and layers, with comments and blank lines beside any of them. The engine's own generator draws it, so a seed gives the same document on every platform.
 * @param seed - The seed.
 * @returns The document.
 * @throws Error when the generator drew a document the validator refuses, which is a defect of the generator.
 */
export function randomDocument(seed: number): MotesDocument {
  const d = new Draw(seed);
  const params = parameters(d);
  const kindsOf = kinds(d);
  const { agent, patch } = kindsOf;
  const reporters = d.chance(ODDS.coinFlip);
  const constants = d.chance(ODDS.coinFlip) ? constantsOf(d) : [];
  const blocks = new Blocks(d, kindsOf, params, { constants, reporters });
  const rules = [patch, ...(agent === undefined ? [] : [agent])].map((kind, index) => {
    const rule = { kind, sequential: !kind.patch || d.chance(ODDS.coinFlip) };
    const trivia = d.trivia();
    const node = {
      body: blocks.body({ depth: BOUNDS.depth, rule, scope: { ...EMPTY, visited: kind } }),
      ...(d.chance(ODDS.coinFlip) ? { every: 1 + d.int(MAX_PERIOD) } : {}),
      mode: rule.sequential ? ("seq" as const) : ("sync" as const),
      name: `rule-${String(index)}`,
      on: kind.id,
    };

    return trivia === undefined ? node : { ...node, trivia };
  });
  const setupTrivia = d.trivia();
  const setupNode = {
    body: blocks.body({ depth: BOUNDS.depth, rule: undefined, scope: EMPTY }),
    salt: d.int(BOUNDS.salt),
  };
  const metricTrivia = d.chance(ODDS.metricTrivia) ? d.trivia() : undefined;
  const document: MotesDocument = {
    agentLayers:
      agent === undefined
        ? []
        : [
            {
              colour: { by: "class", class: AGENT_CLASS },
              kind: agent.id,
              label: d.pick(TEXT_LABELS),
            },
          ],
    ...(constants.length === 0 ? {} : { constants: [...constants] }),
    kinds: agent === undefined ? [patch] : [patch, agent],
    layers: [
      {
        field: patch.fields[0]?.id ?? "alive",
        kind: patch.id,
        label: d.pick(TEXT_LABELS),
        palette: d.pick(PALETTES),
        range: d.chance(ODDS.coinFlip) ? "auto" : BOUNDS_OF_UNIT,
      },
    ],
    metrics: [
      {
        ...(d.chance(ODDS.coinFlip)
          ? {
              body: [
                { k: "let", name: "samples", value: { items: [1, 2], k: "numbers" } },
                {
                  k: "append",
                  name: "samples",
                  value: blocks.number({ ...EMPTY, reporter: true }, 1),
                },
              ],
              e: { k: "length", list: { k: "local", name: "samples" } },
            }
          : { body: [], e: blocks.number({ ...EMPTY, reporter: true }, 1) }),
        id: "measure",
        ...(metricTrivia === undefined ? {} : { trivia: metricTrivia }),
      },
    ],
    name: `model-${String(seed)}`,
    params,
    rules,
    setup: setupTrivia === undefined ? setupNode : { ...setupNode, trivia: setupTrivia },
    space: space(d, params),
    routines: reporters
      ? [
          {
            body: [],
            e: { a: { k: "local", name: "x" }, b: 2, k: "arith", op: "*" },
            gives: "number",
            id: "twice",
            params: [{ name: "x", t: "number" }],
            t: "reporter",
          },
          ...patchReporters(patch),
        ]
      : [],
    v: 2,
    ...(d.chance(ODDS.title) ? { title: d.pick(COMMENT_WORDS) } : {}),
  };
  const checked = checkDocument(document);
  if (!checked.ok) {
    throw new Error(
      `seed ${String(seed)} drew an invalid document: ${JSON.stringify(checked.diagnostics)}`,
    );
  }

  return checked.document;
}
