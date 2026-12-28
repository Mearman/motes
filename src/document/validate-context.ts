import type { DocumentPath, RuleId } from "./diagnostics.ts";
import type {
  Constant,
  Field,
  Kind,
  Parameter,
  Routine,
  RoutineParameter,
  RoutineResult,
} from "./schema.ts";
import type { Expression } from "./schema-nodes.ts";

/** What a value is: a number, a list of numbers, a condition (never stored), a position, a mote of a kind or a list of motes of a kind. */
export type Ty =
  | { readonly t: "condition" }
  | { readonly t: "list"; readonly kind: string }
  | { readonly t: "mote"; readonly kind: string }
  | { readonly t: "number" }
  | { readonly t: "numbers" }
  | { readonly t: "position" };
export type MoteTy = Extract<Ty, { readonly t: "mote" }>;
export type ListTy = Extract<Ty, { readonly t: "list" }>;

export const NUMBER: Ty = { t: "number" };
export const NUMBERS: Ty = { t: "numbers" };
export const CONDITION: Ty = { t: "condition" };
export const POSITION: Ty = { t: "position" };

/** A name a block can read: its type and whether a block may assign it. */
export interface Binding {
  readonly mutable: boolean;
  readonly type: Ty;
}

/** The locals visible in a block: its own and those of the blocks around it. */
export class Scope {
  readonly #names = new Map<string, Binding>();

  readonly #parent: Scope | undefined;

  public constructor(parent: Scope | undefined) {
    this.#parent = parent;
  }

  public lookup(name: string): Binding | undefined {
    return this.#names.get(name) ?? this.#parent?.lookup(name);
  }

  public bind(name: string, binding: Binding): void {
    this.#names.set(name, binding);
  }
}

/** Where a body runs: the setup block (every effect immediate, no visited mote), or a rule that visits the motes one by one or all at once. */
export type Mode = "seq" | "setup" | "sync";

/** A reporter or procedure and what running it may do, which includes what the routines it calls may do. */
export interface RoutineInfo {
  /** The routines its own blocks call, by name, whether or not they are declared. */
  readonly calls: ReadonlySet<string>;
  /** Whether running it draws from the random stream. */
  readonly draws: boolean;
  /** Whether it computes from its arguments, the position of a mote, the parameters and the seed alone, however deep, so a generated field may call it. */
  readonly pure: boolean;
  readonly routine: Routine;
  /** Whether running it writes, removes, moves, spawns or transfers. */
  readonly writes: boolean;
}

/** How many coordinates a position of a space has: the least and the most, which differ only when a parameter chooses the dimensions of a continuous space. */
export interface AxisCount {
  readonly least: number;
  readonly most: number;
}

/**
 * Whether a number of coordinates is one a space can have.
 * @param axes - The space's axes.
 * @param count - The number of coordinates.
 * @returns True when the count lies from the least to the most.
 */
export function holdsAxes(axes: AxisCount, count: number): boolean {
  return count >= axes.least && count <= axes.most;
}

/**
 * The axes of a space as a refusal states them: one number, or the least and the most.
 * @param axes - The space's axes.
 * @returns The text.
 */
export function axesText(axes: AxisCount): string {
  return axes.least === axes.most
    ? String(axes.least)
    : `${String(axes.least)} to ${String(axes.most)}`;
}

/** What the validator knows of one tier: the coordinates of a position in its space, its patches kind and what its space is. */
export interface TierModel {
  readonly axes: AxisCount;
  /** Whether the tier can have more cells than an engine system visits at once, so its patches are visited only through a halo. */
  readonly dense: boolean;
  readonly patch: Kind | undefined;
  /** The tier a star system is around, by name. */
  readonly ring: string | undefined;
  readonly shape:
    "continuous" | "hex" | "lattice" | "ringSystem" | "smallWorld" | "sphere" | "topopolis";
}

/** The document's own names, read once so every block checks against the same tables. */
export interface Model {
  readonly kinds: ReadonlyMap<string, Kind>;
  /** The tier of each kind, by name. */
  readonly kindTiers: ReadonlyMap<string, number>;
  readonly params: ReadonlyMap<string, Parameter>;
  /** The constants a block may read, by name in the order they are declared: every one, or those before a constant that is itself being checked. */
  readonly constants: ReadonlyMap<string, Constant>;
  /** While a constant's value is checked, that constant's name and the names of it and those declared after it, which its value may not read. */
  readonly checking: { readonly below: ReadonlySet<string>; readonly name: string } | undefined;
  readonly routines: ReadonlyMap<string, RoutineInfo>;
  /** Each tier, by index: one for a document of one world. */
  readonly tiers: readonly TierModel[];
  /** The index of each named tier, by name. */
  readonly tierIds: ReadonlyMap<string, number>;
  /** What a routine does, counting the routines it calls, that the engine allows in some places only: nothing for a name no routine has. */
  readonly usesOf: (name: string) => readonly Use[];
}

/** The loops around a block in its own body, as far as their counts are known. */
export interface LoopNest {
  /** How many loops the block is inside. */
  readonly depth: number;
  /** The product of the constant counts and guards of those loops. */
  readonly product: number;
}

/** The blocks that read a space of some shapes only. */
export type SpaceBlock = "lightDelay" | "near" | "orbitPosition";

/** What a block does that the engine allows in some places only. */
export type Use =
  | {
      readonly does:
        "count" | "die" | "draw" | "list" | "near" | "occupants" | "position" | "spawn" | "total";
    }
  /** The mote whose pen changes, that is removed or whose field is written, or `undefined` for one a routine found itself, which no call can give. */
  | { readonly does: "pen" | "remove" | "write"; readonly mote: Expression | undefined }
  /** A block of the space of the tier it runs in. */
  | { readonly does: "space"; readonly block: SpaceBlock }
  | { readonly does: "transfer"; readonly kind: string };

/** Everything a check needs to know about where it is. */
export interface Context {
  /** Whether the block computes a generated field, which reads nothing of the world. */
  readonly generator: boolean;
  /** The loops the block is inside in its own body: none at the top, and a break and a continue need at least one. */
  readonly nest: LoopNest;
  /** Whether the body must give a value, as a metric and a reporter do, so a stop ends nothing there. */
  readonly returns: boolean;
  /** Whether the block is part of a metric, which reads the world and never writes it or draws. */
  readonly metric: boolean;
  readonly mode: Mode;
  readonly model: Model;
  readonly report: (path: DocumentPath, rule: RuleId, message: string) => void;
  readonly scope: Scope;
  /** The kind of the visited mote: set in a rule only. */
  readonly visited: Kind | undefined;
  /** The tier the block acts in, whose space and patches its blocks mean: a rule's and a setup's own, the first in a metric, a routine and a layer, the child's in a coupling. */
  readonly tier: number;
  /** The tiers whose kinds the block may name: its own in a rule and a setup, the parent and the child in a coupling, every tier in a metric. */
  readonly reach: ReadonlySet<number> | "all";
  /** Whether the block is part of a coupling, which reads and writes the motes of its two tiers and records watermarks, and never draws or spawns. */
  readonly coupling: boolean;
  /** Where what the blocks do is collected, while a routine is read for what a call of it does; `undefined` while the document is checked. */
  readonly uses: Use[] | undefined;
}

/**
 * The tier a block acts in.
 * @param c - The context.
 * @returns The tier.
 * @throws Error for a tier the document does not have, which the validator never makes.
 */
export function tierOf(c: Context): TierModel {
  const tier = c.model.tiers[c.tier];
  if (tier === undefined) {
    throw new Error(`the document has no tier ${String(c.tier)}`);
  }

  return tier;
}

/**
 * The type of what a routine's parameter holds or a reporter gives.
 * @param declared - The parameter, or the result.
 * @returns The type.
 */
export function declaredTy(declared: RoutineParameter | RoutineResult): Ty {
  if (typeof declared === "string") {
    return { t: declared };
  }
  if (declared.t === "mote") {
    return { kind: declared.kind, t: "mote" };
  }

  return declared.t === "motes" ? { kind: declared.kind, t: "list" } : { t: declared.t };
}

export function describe(type: Ty): string {
  return type.t === "mote" || type.t === "list" ? `${type.t} of ${type.kind}` : type.t;
}

export function same(left: Ty, right: Ty): boolean {
  if (left.t === "mote" || left.t === "list") {
    return right.t === left.t && right.kind === left.kind;
  }

  return left.t === right.t;
}

export function isMe(node: Expression): boolean {
  return typeof node === "object" && node.k === "me";
}

export function fieldOf(kind: Kind, name: string): Field | undefined {
  return kind.fields.find((field) => field.id === name);
}

export function kindNamed(name: string, path: DocumentPath, c: Context): Kind | undefined {
  const kind = c.model.kinds.get(name);
  if (kind === undefined) {
    c.report(path, "unknown-kind", `The kind ${name} is not declared.`);

    return undefined;
  }
  const tier = c.model.kindTiers.get(name);
  if (c.reach !== "all" && tier !== undefined && !c.reach.has(tier)) {
    c.report(
      path,
      "tier-kind",
      `${name} is a kind of another tier, which this block cannot reach.`,
    );
  }

  return kind;
}

export function fieldNamed(
  kind: Kind,
  name: string,
  path: DocumentPath,
  c: Context,
): Field | undefined {
  const field = fieldOf(kind, name);
  if (field === undefined) {
    c.report(path, "unknown-field", `The kind ${kind.id} has no field ${name}.`);
  }

  return field;
}

export function patchKind(path: DocumentPath, c: Context): Kind | undefined {
  const { patch } = tierOf(c);
  if (patch === undefined) {
    c.report(path, "no-patches", "This block needs the patches, and no kind is a patches kind.");
  }

  return patch;
}

/** Where a check points and what it is checking, for the message. */
export interface Site {
  readonly path: DocumentPath;
  readonly what: string;
}

export function expect(type: Ty | undefined, wanted: Ty["t"], c: Context, at: Site): boolean {
  if (type === undefined) {
    return false;
  }
  if (type.t !== wanted) {
    c.report(at.path, "type-mismatch", `${at.what} must be a ${wanted}, not a ${describe(type)}.`);

    return false;
  }

  return true;
}

/**
 * Whether two values of the document are the same, member by member.
 * @param left - A value.
 * @param right - Another.
 * @returns True when they have the same members with the same values.
 */
export function equal(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((entry, index) => equal(entry, right[index]))
    );
  }
  if (typeof left === "object" && left !== null && typeof right === "object" && right !== null) {
    const keys = Object.keys(left);

    return (
      keys.length === Object.keys(right).length &&
      keys.every((key) => equal(Reflect.get(left, key), Reflect.get(right, key)))
    );
  }

  return Object.is(left, right);
}
