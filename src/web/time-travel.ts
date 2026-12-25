/**
 * What time travel needs of a world: a world built with `createWorld` has it, and a registered model's world has it with `restore` as `load`.
 */
export interface TravelWorld {
  /** The ticks computed so far. */
  readonly tick: number;
  /** Computes one tick. */
  step: () => void;
  /** The state as bytes. */
  serialise: () => Uint8Array;
  /**
   * Replaces the whole state in place with bytes `serialise` gave.
   * @param bytes - The snapshot.
   */
  load: (bytes: Uint8Array) => void;
}

/**
 * What time travel needs of a built model: a world it can step, snapshot and load into, and the metrics that read that same world.
 */
export interface TravelInstance {
  /** The world. `load` must replace its whole state in place, so `metrics` keeps reading it. */
  readonly world: TravelWorld;
  /**
   * Named numbers that summarise the current state.
   * @returns The metrics.
   */
  metrics: () => Record<string, number>;
}

/**
 * How a run is built and how much of its past is kept.
 */
export interface TimeTravelOptions {
  /**
   * Builds the model at tick 0. Called once; every later restore loads a snapshot into the same instance.
   * @returns The instance.
   */
  build: () => TravelInstance;
  /** The initial distance in ticks between snapshots. A positive integer. Thinning doubles it. */
  interval: number;
  /** The most bytes the snapshots may hold together, apart from the one at tick 0, which is always kept. A non-negative number. */
  budgetBytes: number;
}

/**
 * A simulation that can be moved to any tick.
 */
export interface TimeTravel {
  /** The instance, at the current tick. */
  readonly instance: TravelInstance;
  /** The current tick. */
  readonly tick: number;
  /** The metrics at every tick from 0 to the furthest tick reached so far, by tick. They are a function of the tick, so seeking never changes them. */
  readonly history: readonly Readonly<Record<string, number>>[];
  /** The ticks that hold a snapshot, ascending. Tick 0 is always one. */
  readonly snapshotTicks: readonly number[];
  /** The bytes the snapshots hold, tick 0 included. */
  readonly snapshotBytes: number;
  /** The current distance between snapshots, which doubles each time the budget forces thinning. No tick is further than this from a snapshot at or before it, once the run has reached it. */
  readonly spacing: number;
  /** Computes one tick. A tick that throws leaves the run at the tick before it, in the state it had. */
  step: () => void;
  /**
   * Computes several ticks.
   * @param ticks - How many.
   */
  run: (ticks: number) => void;
  /**
   * Moves to a tick, in either direction. The state there is byte for byte that of a straight run to it: the nearest snapshot at or before the tick is loaded (or the current state is used when it is nearer) and the remaining ticks are stepped.
   * @param tick - A non-negative integer.
   * @throws RangeError when the tick is not a non-negative integer.
   */
  seek: (tick: number) => void;
  /**
   * The state at a tick, without moving: the run is at the same tick afterwards, in the same state.
   * @param tick - A non-negative integer.
   * @returns The snapshot of the world there.
   * @throws RangeError when the tick is not a non-negative integer.
   */
  snapshotAt: (tick: number) => Uint8Array;
}

function checkPositive(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer, received ${String(value)}`);
  }
}

/**
 * Starts a run that can be rewound.
 *
 * A snapshot is taken every `spacing` ticks as the run advances. When the snapshots outgrow the budget, every second one is dropped and the spacing doubles, which keeps coverage of the whole run at a coarser grain rather than forgetting its start or its end.
 * @param options - The builder, the interval and the budget.
 * @returns The run, at tick 0.
 * @throws RangeError when the interval is not a positive integer or the budget is negative.
 */
export function createTimeTravel(options: Readonly<TimeTravelOptions>): TimeTravel {
  checkPositive("the snapshot interval", options.interval);
  if (!(options.budgetBytes >= 0)) {
    throw new RangeError("the snapshot budget must not be negative");
  }
  const instance = options.build();
  const { world } = instance;
  const snapshots = new Map<number, Uint8Array>();
  const history: Record<string, number>[] = [];
  let spacing = options.interval;
  let bytes = 0;

  function store(tick: number): void {
    const snapshot = world.serialise();
    snapshots.set(tick, snapshot);
    bytes += snapshot.length;
  }

  function thin(): void {
    while (bytes > options.budgetBytes && snapshots.size > 1) {
      spacing *= 2;
      for (const [tick, snapshot] of snapshots) {
        if (tick !== 0 && tick % spacing !== 0) {
          snapshots.delete(tick);
          bytes -= snapshot.length;
        }
      }
    }
  }

  function record(): void {
    if (history.length === world.tick) {
      history.push(instance.metrics());
    }
  }

  function step(): void {
    const { tick } = world;
    try {
      world.step();
    } catch (error) {
      // The world is part way through the tick, so the state before it is computed again; those ticks have been computed before, so none of them fails.
      const [, before] = nearestSnapshotAtOrBefore(tick);
      world.load(before);
      while (world.tick < tick) {
        world.step();
      }
      throw error;
    }
    record();
    if (world.tick % spacing === 0 && !snapshots.has(world.tick)) {
      store(world.tick);
      thin();
    }
  }

  function nearestSnapshotAtOrBefore(tick: number): [number, Uint8Array] {
    let best: [number, Uint8Array] | undefined;
    for (const entry of snapshots) {
      if (entry[0] <= tick && (best === undefined || entry[0] > best[0])) {
        best = entry;
      }
    }
    if (best === undefined) {
      throw new Error("the snapshot at tick 0 is missing");
    }

    return best;
  }

  function seek(tick: number): void {
    if (!Number.isInteger(tick) || tick < 0) {
      throw new RangeError(`a tick must be a non-negative integer, received ${String(tick)}`);
    }
    const [start, bytesAtStart] = nearestSnapshotAtOrBefore(tick);
    // The current state is the better start when it is at or before the target and no further back than the snapshot.
    if (world.tick > tick || world.tick < start) {
      world.load(bytesAtStart);
    }
    while (world.tick < tick) {
      step();
    }
  }

  store(0);
  record();

  return {
    get history() {
      return history;
    },
    instance,
    run: (ticks) => {
      for (let index = 0; index < ticks; index++) {
        step();
      }
    },
    seek,
    snapshotAt: (tick) => {
      const here = world.serialise();
      try {
        seek(tick);

        return world.serialise();
      } finally {
        world.load(here);
      }
    },
    get snapshotBytes() {
      return bytes;
    },
    get snapshotTicks() {
      return [...snapshots.keys()].toSorted((a, b) => a - b);
    },
    get spacing() {
      return spacing;
    },
    step,
    get tick() {
      return world.tick;
    },
  };
}
