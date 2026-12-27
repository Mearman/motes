import { equal, isMe, tierOf } from "./validate-context.ts";
import type { DocumentPath, RuleId } from "./diagnostics.ts";
import type { Routine } from "./schema.ts";
import type { Expression } from "./schema-nodes.ts";
import type { Context, SpaceBlock, TierModel, Use } from "./validate-context.ts";

/** The places the engine refuses some of what a block can do. A metric is not one here: every block that writes or draws is refused in one, whatever it does (`metric-reporter`). */
type Place = "coupling" | "rule" | "setup";

/** What each use does, as a refusal says it after "which". */
const DOES: Readonly<Record<Exclude<Use["does"], "space">, string>> = {
  count: "counts all the motes of a kind",
  die: "removes an agent",
  draw: "draws from the random stream",
  list: "lists all the agents of a kind",
  near: "finds the agents near a mote",
  occupants: "finds the agents in a cell",
  pen: "changes a pen",
  position: "reads the position of an agent",
  remove: "removes an agent",
  spawn: "spawns an agent",
  total: "totals a field over a kind",
  transfer: "transfers a conserved field",
  write: "writes a field",
};

/** What the engine refuses wherever it is used in each place, with the rule that says so, as `ruleAccess`, `worldAccess` and `couplingAccess` of the model API refuse it. A rule's pens, writes, removals and transfers depend on the mote or the kind, and are checked apart. */
const REFUSED: Readonly<Record<Place, Partial<Record<Exclude<Use["does"], "space">, RuleId>>>> = {
  coupling: {
    count: "read-place",
    die: "coupling-effect",
    draw: "coupling-effect",
    list: "read-place",
    near: "read-place",
    occupants: "read-place",
    pen: "coupling-effect",
    position: "read-place",
    spawn: "coupling-effect",
    transfer: "coupling-effect",
  },
  rule: { count: "read-place", list: "read-place", total: "read-place" },
  setup: { die: "effect-place", transfer: "effect-place" },
};

/**
 * The place a block runs in.
 * @param c - The context.
 * @returns The place, or `undefined` in a metric, in a generated field, which reads nothing, and in a routine, which runs where it is called.
 */
function placeOf(c: Context): Place | undefined {
  if (c.coupling) {
    return "coupling";
  }
  if (c.metric || c.generator) {
    return undefined;
  }
  if (c.visited !== undefined) {
    return "rule";
  }

  return c.mode === "setup" ? "setup" : undefined;
}

/** The shapes of space each block reads, and what it reads there. */
const SPACE_BLOCKS: Readonly<
  Record<SpaceBlock, { readonly reads: string; readonly shapes: readonly TierModel["shape"][] }>
> = {
  lightDelay: {
    reads: "A light delay is between cells of a topopolis or bodies of a star system",
    shapes: ["ringSystem", "topopolis"],
  },
  near: { reads: "near measures distances in a continuous space", shapes: ["continuous"] },
  orbitPosition: {
    reads: "An orbit position is of a body of a star system",
    shapes: ["ringSystem"],
  },
};

/** A refusal: the rule broken and why. */
interface Refusal {
  readonly message: string;
  readonly rule: RuleId;
}

/** Whether the mote a use acts on is the one the rule visits. */
function visits(mote: Expression | undefined): boolean {
  return mote !== undefined && isMe(mote);
}

/**
 * Why a place refuses a use.
 * @param use - What the block does.
 * @param c - The context.
 * @param through - The routine that does it, when the block is a call of one.
 * @returns The refusal, or `undefined` when the block may do it here.
 */
function refusalOf(use: Use, c: Context, through: string | undefined): Refusal | undefined {
  if (use.does === "space") {
    const { reads, shapes } = SPACE_BLOCKS[use.block];

    return shapes.includes(tierOf(c).shape)
      ? undefined
      : {
          message:
            through === undefined
              ? `${reads}.`
              : `${reads}, and ${through} reads one in the tier it is called in.`,
          rule: "space-block",
        };
  }
  const place = placeOf(c);
  if (place === undefined) {
    return undefined;
  }
  const rule = REFUSED[place][use.does];
  if (rule !== undefined) {
    return {
      message:
        through === undefined
          ? `A ${place} never ${DOES[use.does]}.`
          : `A ${place} may not call ${through}, which ${DOES[use.does]}.`,
      rule,
    };
  }
  if (place !== "rule") {
    return undefined;
  }
  const called = through === undefined ? "" : `, and ${through} does otherwise`;
  if (use.does === "pen" && !visits(use.mote)) {
    return {
      message: `A rule changes the pen of the mote it visits only; the setup changes any mote's${called}.`,
      rule: "pen-mote",
    };
  }
  if (c.mode === "sync" && (use.does === "remove" || use.does === "write") && !visits(use.mote)) {
    const verb = use.does === "remove" ? "remove" : "write to";

    return {
      message: `A rule that runs all motes at once ${use.does === "remove" ? "removes" : "writes"} only the visited mote${called}; use a sequential rule to ${verb} another.`,
      rule: "sequential-only",
    };
  }
  if (use.does === "transfer" && use.kind !== c.visited?.id) {
    return {
      message: `A rule transfers a field of the kind it visits only, and ${use.kind} is another${called}.`,
      rule: "effect-place",
    };
  }

  return undefined;
}

/**
 * Checks what a block does against the place it runs in, or, while the uses of a routine are collected, adds it to them.
 * @param uses - What the block does.
 * @param path - The block's path.
 * @param c - The context.
 * @param through - The routine that does it, when the block is a call of one.
 */
export function checkUses(
  uses: readonly Use[],
  path: DocumentPath,
  c: Context,
  through?: string,
): void {
  if (c.uses !== undefined) {
    c.uses.push(...uses);

    return;
  }
  const told = new Set<string>();
  for (const use of uses) {
    const refusal = refusalOf(use, c, through);
    if (refusal !== undefined && !told.has(refusal.message)) {
      told.add(refusal.message);
      c.report(path, refusal.rule, refusal.message);
    }
  }
}

/** Whether a statement at any depth gives a local another value. */
function assigns(value: unknown, name: string): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  return (
    (Reflect.get(value, "k") === "assign" && Reflect.get(value, "name") === name) ||
    Reflect.ownKeys(value).some((key) => assigns(Reflect.get(value, key), name))
  );
}

/**
 * What a routine does, as a call of it sees it: a pen, a write and a removal are of the mote a parameter was given, or of one the routine found itself.
 * @param routine - The routine.
 * @param uses - What its blocks do, and those of the routines it calls.
 * @returns Each use once. The mote it acts on is a local that names a parameter the routine never assigns, or `undefined`.
 */
export function routineUses(routine: Routine, uses: readonly Use[]): readonly Use[] {
  const isParameter = (mote: Expression | undefined): boolean =>
    typeof mote === "object" &&
    mote.k === "local" &&
    routine.params.some((param) => param.name === mote.name) &&
    !assigns(routine.body, mote.name);
  const seen = uses.map((use): Use =>
    "mote" in use ? { ...use, mote: isParameter(use.mote) ? use.mote : undefined } : use,
  );

  return seen.filter((use, index) => seen.findIndex((other) => equal(other, use)) === index);
}

/**
 * What a call does where it is made.
 * @param uses - What the routine does, as `routineUses` gives it.
 * @param routine - The routine.
 * @param args - The arguments of the call.
 * @returns The uses, the mote each acts on the argument its parameter was given.
 */
export function callUses(
  uses: readonly Use[],
  routine: Routine,
  args: readonly Expression[],
): readonly Use[] {
  return uses.map((use): Use => {
    if (!("mote" in use) || typeof use.mote !== "object" || use.mote.k !== "local") {
      return use;
    }
    const { name } = use.mote;

    return { ...use, mote: args[routine.params.findIndex((param) => param.name === name)] };
  });
}
