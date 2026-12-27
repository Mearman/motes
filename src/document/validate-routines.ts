import type { RoutineInfo } from "./validate-context.ts";
import type { Routine } from "./schema.ts";

/** The tags of the blocks that change the world. */
const WRITING: ReadonlySet<string> = new Set([
  "change",
  "clearDrawing",
  "die",
  "emit",
  "focus",
  "move",
  "penColour",
  "penDown",
  "penUp",
  "penWidth",
  "set",
  "spawn",
  "transfer",
  "watermark",
]);

/** The tags of the blocks that draw from the random stream. */
export const DRAWING: ReadonlySet<string> = new Set(["below", "chance", "pick", "random"]);

/**
 * The tags of the blocks that compute from values alone: what a generated field may use besides its cell's position, the parameters and the seed. A routine that uses any other block reads the world, draws or writes.
 */
export const PURE_EXPRESSIONS: ReadonlySet<string> = new Set([
  "and",
  "arith",
  "ascending",
  "at",
  "call",
  "cellIndex",
  "cellOf",
  "centreOf",
  "choice",
  "cmp",
  "cond",
  "const",
  "contains",
  "coordinate",
  "false",
  "fractalNoise",
  "infinity",
  "item",
  "length",
  "local",
  "math",
  "me",
  "minus",
  "motes",
  "not",
  "numbers",
  "or",
  "param",
  "pos",
  "rem",
  "seed",
  "slot",
  "take",
  "true",
  "valueNoise",
]);

/** The tags of the steps that change only locals, which a pure reporter may take. */
const PURE_STATEMENTS: ReadonlySet<string> = new Set([
  "append",
  "assign",
  "break",
  "bump",
  "comment",
  "continue",
  "each",
  "if",
  "let",
  "repeat",
  "repeatUntil",
  "setItem",
  "stop",
]);

/** What a routine's own blocks do: whether they write or draw, which routines they call and whether every block computes from values alone. */
interface Found {
  readonly calls: ReadonlySet<string>;
  readonly draws: boolean;
  readonly pure: boolean;
  readonly writes: boolean;
}

/** What running a routine may do, with what the routines it calls may do. */
interface Effects {
  readonly draws: boolean;
  readonly pure: boolean;
  readonly writes: boolean;
}

/**
 * Every node of a part of a document that carries a tag, at any depth, outermost first.
 * @param value - Any part of a document.
 */
function* taggedNodes(value: unknown): Generator<{ readonly name: unknown; readonly tag: string }> {
  if (Array.isArray(value)) {
    for (const element of value) {
      yield* taggedNodes(element);
    }
  } else if (typeof value === "object" && value !== null) {
    const tag: unknown = Reflect.get(value, "k");
    if (typeof tag === "string") {
      yield { name: Reflect.get(value, "name"), tag };
    }
    for (const key of Reflect.ownKeys(value)) {
      yield* taggedNodes(Reflect.get(value, key));
    }
  }
}

function direct(routine: Routine): Found {
  const nodes = [
    ...taggedNodes(routine.body),
    ...(routine.t === "reporter" ? taggedNodes(routine.e) : []),
  ];

  return {
    calls: new Set(
      nodes.flatMap((node) =>
        (node.tag === "call" || node.tag === "invoke") && typeof node.name === "string"
          ? [node.name]
          : [],
      ),
    ),
    draws: nodes.some((node) => DRAWING.has(node.tag)),
    pure: nodes.every((node) => PURE_EXPRESSIONS.has(node.tag) || PURE_STATEMENTS.has(node.tag)),
    writes: nodes.some((node) => WRITING.has(node.tag)),
  };
}

/**
 * What each routine does counting the routines it calls, however deep.
 * @param own - What each routine's own blocks do.
 * @returns The effects of each routine.
 */
function transitive(own: ReadonlyMap<string, Found>): ReadonlyMap<string, Effects> {
  let effects = new Map<string, Effects>(
    [...own].map(([name, found]) => [
      name,
      { draws: found.draws, pure: found.pure, writes: found.writes },
    ]),
  );
  for (let changed = true; changed;) {
    const next = new Map<string, Effects>(
      [...own].map(([name, found]) => {
        const callees = [...found.calls].map((callee) => effects.get(callee));
        const mine = effects.get(name);

        return [
          name,
          {
            draws: mine?.draws === true || callees.some((callee) => callee?.draws === true),
            pure: mine?.pure === true && callees.every((callee) => callee?.pure !== false),
            writes: mine?.writes === true || callees.some((callee) => callee?.writes === true),
          },
        ];
      }),
    );
    changed = [...next].some(
      ([name, found]) =>
        found.draws !== effects.get(name)?.draws ||
        found.pure !== effects.get(name)?.pure ||
        found.writes !== effects.get(name)?.writes,
    );
    effects = next;
  }

  return effects;
}

/**
 * The routines of a document with what running each may do: it writes or draws when its own blocks do or a routine it calls does, however deep. A call that names no routine is left for the call's own check to report, and a cycle of calls (which the recursion check reports) adds nothing beyond what its members do.
 * @param routines - The document's reporters and procedures.
 * @returns Each routine by its name.
 */
export function routineInfos(routines: readonly Routine[]): ReadonlyMap<string, RoutineInfo> {
  const own = new Map(routines.map((routine) => [routine.id, direct(routine)]));
  const effects = transitive(own);

  return new Map(
    routines.map((routine) => [
      routine.id,
      {
        calls: own.get(routine.id)?.calls ?? new Set<string>(),
        draws: effects.get(routine.id)?.draws === true,
        pure: effects.get(routine.id)?.pure === true,
        routine,
        writes: effects.get(routine.id)?.writes === true,
      },
    ]),
  );
}

/**
 * Whether a routine can reach itself through the calls of the routines it calls.
 * @param start - The routine's name.
 * @param calls - The routines each routine calls.
 * @returns True when it lies on a cycle of calls.
 */
function reachesItself(start: string, calls: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  const seen = new Set<string>();
  const pending = [...(calls.get(start) ?? [])];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (name === start) {
      return true;
    }
    if (!seen.has(name)) {
      seen.add(name);
      pending.push(...(calls.get(name) ?? []));
    }
  }

  return false;
}

/**
 * The routines that call themselves, directly or through others.
 * @param routines - The document's reporters and procedures.
 * @returns The name of each routine that lies on a cycle of calls.
 */
export function recursiveRoutines(routines: readonly Routine[]): ReadonlySet<string> {
  const calls = new Map(routines.map((routine) => [routine.id, direct(routine).calls]));

  return new Set([...calls.keys()].filter((name) => reachesItself(name, calls)));
}
