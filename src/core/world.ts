import { validateKind } from "./kind.ts";
import type { Column } from "./kind.ts";
import { createRng, createRngFromState } from "./rng.ts";
import { readSnapshot, writeSnapshot } from "./snapshot.ts";
import { KindStore } from "./store.ts";
import { settleTransfers } from "./transfer.ts";
import type { Transfer } from "./transfer.ts";
import type { Context, Mote, SpawnInit, SystemSpec, World, WorldSpec } from "./world-types.ts";

interface PendingSpawn {
  readonly kind: string;
  readonly init: SpawnInit;
}

/**
 * Builds a world: one store per kind, a generator from the seed, and anchored motes with ids in kind order.
 * @param spec - The space, seed, kinds and systems.
 * @returns A world at tick 0.
 * @throws RangeError when the specification is inconsistent (duplicate or unknown names, invalid fields or periods).
 */
export function createWorld(spec: WorldSpec): World {
  return buildWorld(spec, undefined);
}

/**
 * Rebuilds a world from the bytes of `World.serialise`.
 * @param spec - The same specification the snapshot was taken from.
 * @param bytes - The snapshot.
 * @returns A world that continues exactly as the original would have.
 * @throws RangeError when the bytes are not a snapshot of this specification.
 */
export function restoreWorld(spec: WorldSpec, bytes: Uint8Array): World {
  return buildWorld(spec, bytes);
}

function buildWorld(spec: WorldSpec, snapshot: Uint8Array | undefined): World {
  const { space } = spec;
  const stores = new Map<string, KindStore>();
  for (const kind of spec.kinds) {
    validateKind(kind);
    if (stores.has(kind.name)) {
      throw new RangeError(`the kind ${kind.name} is declared twice`);
    }
    stores.set(kind.name, new KindStore(kind, space));
  }
  for (const system of spec.systems) {
    if (!stores.has(system.kind)) {
      throw new RangeError(`the system ${system.name} visits the unknown kind ${system.kind}`);
    }
    const period = system.period ?? 1;
    if (!Number.isInteger(period) || period < 1) {
      throw new RangeError(`the system ${system.name} has the invalid period ${String(period)}`);
    }
  }
  const orderedStores = spec.kinds.map((kind) => storeOf(kind.name));

  function storeOf(kind: string): KindStore {
    const store = stores.get(kind);
    if (store === undefined) {
      throw new RangeError(`unknown kind ${kind}`);
    }

    return store;
  }

  let tick = 0;
  let nextId = 0;
  let rng = createRng(spec.seed);

  // Anchored motes are created with the world, one per cell, with ids in kind order.
  for (const store of orderedStores) {
    if (store.spec.anchored) {
      for (let slot = 0; slot < store.highWater; slot++) {
        store.ids[slot] = nextId;
        store.slotOfId.set(nextId, slot);
        nextId += 1;
      }
    }
  }
  function load(bytes: Uint8Array): void {
    // A generated chunk the snapshot does not list must be regenerated, not kept from the state being replaced, so every chunk starts unrealised.
    for (const store of orderedStores) {
      for (const state of store.generated.values()) {
        state.realised.fill(0);
      }
    }
    const header = readSnapshot(bytes, orderedStores);
    tick = header.tick;
    nextId = header.nextId;
    rng = createRngFromState(header.rng);
    for (const store of orderedStores) {
      store.rebuildIndex();
    }
  }

  if (snapshot !== undefined) {
    load(snapshot);
  }

  function spawnNow(kind: string, init: SpawnInit, allowConserved: boolean): number {
    const store = storeOf(kind);
    if (store.spec.anchored) {
      throw new RangeError(`${kind} is anchored: its motes are created with the world`);
    }
    if (init.position.length !== store.dimensions) {
      throw new RangeError(`${kind} needs ${String(store.dimensions)} position coordinates`);
    }
    for (const name of Object.keys(init.fields ?? {})) {
      if (store.fieldOf(name).quantum !== undefined && !allowConserved) {
        throw new RangeError(`${kind}.${name} is conserved: a behaviour cannot create it`);
      }
    }
    const slot = store.allocate();
    store.ids[slot] = nextId;
    store.slotOfId.set(nextId, slot);
    nextId += 1;
    store.positions.set(init.position, slot * store.dimensions);
    store.indexSlot(slot);
    for (const [name, value] of Object.entries(init.fields ?? {})) {
      store.columnOf(name)[slot] = value;
    }

    return store.ids[slot] ?? -1;
  }

  /** Visits the living motes of a store in the order the system's mode defines. */
  function visitOrder(store: KindStore, mode: SystemSpec["mode"]): number[] {
    const order: number[] = [];
    for (let slot = 0; slot < store.highWater; slot++) {
      if (store.alive[slot] === 1) {
        order.push(slot);
      }
    }
    if (mode === "sequential") {
      // Fisher-Yates from the world's generator, so the order is reproducible from the state.
      for (let index = order.length - 1; index > 0; index--) {
        const other = rng.nextInt(index + 1);
        const held = order[index];
        const swapped = order[other];
        if (held === undefined || swapped === undefined) {
          throw new Error("shuffle index out of range");
        }
        order[index] = swapped;
        order[other] = held;
      }
    }

    return order;
  }

  function runSystem(system: SystemSpec): void {
    const store = storeOf(system.kind);
    // A pass visits every mote of the kind, so its generated fields are filled in before the copies a synchronous pass takes.
    store.realiseAll();
    const synchronous = system.mode === "synchronous";
    const front = store.columns;
    // A synchronous pass reads `front` and writes `back`; a sequential pass reads and writes `front`.
    const back = new Map<string, Column>();
    let backPositions = store.positions;
    if (synchronous) {
      for (const [name, column] of front) {
        back.set(name, column.slice());
      }
      backPositions = store.positions.slice();
    }
    const written = synchronous ? back : front;
    const pendingSpawns: PendingSpawn[] = [];
    const pendingKills: number[] = [];
    const requests = new Map<string, Transfer[]>();
    const tickNow = tick;
    let current = 0;

    const mote: Mote = {
      get cell(): number | undefined {
        return store.spec.anchored ? current : space.cellContaining(positionOf(current));
      },
      get id(): number {
        return store.ids[current] ?? -1;
      },
      get position(): readonly number[] {
        return positionOf(current);
      },
      get slot(): number {
        return current;
      },
      get: (field) => store.columnOf(field)[current] ?? 0,
      kill: () => {
        if (store.spec.anchored) {
          throw new RangeError(`${store.spec.name} is anchored and cannot be killed`);
        }
        if (synchronous) {
          pendingKills.push(current);
        } else {
          store.release(current);
        }
      },
      moveTo: (point) => {
        if (store.spec.anchored) {
          throw new RangeError(`${store.spec.name} is anchored and cannot move`);
        }
        if (synchronous) {
          backPositions.set(point, current * store.dimensions);
        } else {
          store.unindexSlot(current);
          store.positions.set(point, current * store.dimensions);
          store.indexSlot(current);
        }
      },
      set: (field, value) => {
        if (store.spec.fields[field]?.quantum !== undefined) {
          throw new RangeError(`${store.spec.name}.${field} is conserved: use transfer`);
        }
        const column = written.get(field);
        if (column === undefined) {
          throw new RangeError(`${store.spec.name} has no field ${field}`);
        }
        column[current] = value;
      },
    };

    function positionOf(slot: number): readonly number[] {
      if (store.spec.anchored) {
        return space.centreOf(slot);
      }
      const start = slot * store.dimensions;

      return Array.from(store.positions.subarray(start, start + store.dimensions));
    }

    const context: Context = {
      rng,
      kill: (kind, slot) => {
        if (synchronous) {
          throw new RangeError(
            "a synchronous pass cannot remove other motes: use a sequential system",
          );
        }
        const other = storeOf(kind);
        if (other.spec.anchored) {
          throw new RangeError(`${kind} is anchored and cannot be killed`);
        }
        if (other.alive[slot] !== 1) {
          throw new RangeError(`slot ${String(slot)} of ${kind} is not a living mote`);
        }
        other.release(slot);
      },
      occupants: (kind, cell) => storeOf(kind).occupantsOf(cell),
      read: (kind, slot, field) => storeOf(kind).read(field, slot),
      space,
      spawn: (kind, init) => {
        for (const name of Object.keys(init.fields ?? {})) {
          if (storeOf(kind).spec.fields[name]?.quantum !== undefined) {
            throw new RangeError(`${kind}.${name} is conserved: a behaviour cannot create it`);
          }
        }
        if (synchronous) {
          pendingSpawns.push({ init, kind });
        } else {
          spawnNow(kind, init, false);
        }
      },
      get tick(): number {
        return tickNow;
      },
      write: (kind, slot, field, value) => {
        if (synchronous) {
          throw new RangeError(
            "a synchronous pass cannot write other motes: use a sequential system",
          );
        }
        const other = storeOf(kind);
        if (other.fieldOf(field).quantum !== undefined) {
          throw new RangeError(`${kind}.${field} is conserved: use transfer`);
        }
        other.write(field, slot, value);
      },
      transfer: (field, from, to, amount) => {
        if (store.spec.fields[field]?.quantum === undefined) {
          throw new RangeError(`${store.spec.name}.${field} is not conserved`);
        }
        const list = requests.get(field) ?? [];
        list.push({ amount, from, to });
        requests.set(field, list);
      },
    };

    for (const slot of visitOrder(store, system.mode)) {
      if (store.alive[slot] !== 1) {
        continue;
      }
      current = slot;
      system.run(mote, context);
    }

    // Transfers settle at the end of the pass against the values the pass produced.
    for (const [field, list] of requests) {
      const column = written.get(field);
      const quantum = store.spec.fields[field]?.quantum;
      if (!(column instanceof Float64Array) || quantum === undefined) {
        throw new Error(`${field} is not a conserved f64 field`);
      }
      const balances = column.subarray(0, store.highWater);
      const change = settleTransfers(balances, list, quantum);
      for (const [slot, delta] of change.entries()) {
        balances[slot] = (balances[slot] ?? 0) + delta;
      }
    }
    if (synchronous) {
      for (const [name, column] of back) {
        front.set(name, column);
      }
      store.positions.set(backPositions);
      store.rebuildIndex();
      for (const slot of pendingKills) {
        if (store.alive[slot] === 1) {
          store.release(slot);
        }
      }
      for (const { init, kind } of pendingSpawns) {
        spawnNow(kind, init, false);
      }
    }
  }

  function step(): void {
    for (const system of spec.systems) {
      if (tick % (system.period ?? 1) === 0) {
        runSystem(system);
      }
    }
    tick += 1;
  }

  return {
    count: (kind) => storeOf(kind).liveCount,
    read: (kind, slot, field) => storeOf(kind).read(field, slot),
    run: (ticks) => {
      for (let index = 0; index < ticks; index++) {
        step();
      }
    },
    occupants: (kind, cell) => storeOf(kind).occupantsOf(cell),
    positionOf: (kind, slot) => {
      const store = storeOf(kind);
      if (store.spec.anchored) {
        return space.centreOf(slot);
      }
      const start = slot * store.dimensions;

      return Array.from(store.positions.subarray(start, start + store.dimensions));
    },
    slotOf: (kind, id) => storeOf(kind).slotOfId.get(id),
    load,
    serialise: () => writeSnapshot({ nextId, rng: rng.state(), tick }, orderedStores),
    spawn: (kind, init) => spawnNow(kind, init, true),
    step,
    get tick(): number {
      return tick;
    },
    total: (kind, field) => {
      const store = storeOf(kind);
      store.realiseAll();
      const column = store.columnOf(field);
      let sum = 0;
      for (let slot = 0; slot < store.highWater; slot++) {
        if (store.alive[slot] === 1) {
          sum += column[slot] ?? 0;
        }
      }

      return sum;
    },
    write: (kind, slot, field, value) => {
      storeOf(kind).write(field, slot, value);
    },
  };
}
