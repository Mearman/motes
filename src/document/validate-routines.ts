import type { RoutineInfo } from "./validate-context.ts";
import type { Routine } from "./schema.ts";

/** The tags of the blocks that change the world. */
const WRITING: ReadonlySet<string> = new Set(["change", "die", "move", "set", "spawn", "transfer"]);

/** The tags of the blocks that draw from the random stream. */
const DRAWING: ReadonlySet<string> = new Set(["below", "chance", "pick", "random"]);

/** What a routine's own blocks do: whether they write or draw, and which routines they call. */
interface Found {
  readonly calls: ReadonlySet<string>;
  readonly draws: boolean;
  readonly writes: boolean;
}

/** What running a routine may do, with what the routines it calls may do. */
interface Effects {
  readonly draws: boolean;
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
    [...own].map(([name, found]) => [name, { draws: found.draws, writes: found.writes }]),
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
            writes: mine?.writes === true || callees.some((callee) => callee?.writes === true),
          },
        ];
      }),
    );
    changed = [...next].some(
      ([name, found]) =>
        found.draws !== effects.get(name)?.draws || found.writes !== effects.get(name)?.writes,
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
  const effects = transitive(new Map(routines.map((routine) => [routine.id, direct(routine)])));

  return new Map(
    routines.map((routine) => [
      routine.id,
      {
        draws: effects.get(routine.id)?.draws === true,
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
