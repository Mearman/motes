import type { ParameterValue, Values } from "../models.ts";
import {
  createContinuousSpace,
  createCubicLattice,
  createGeodesicSphere,
  createHexLattice,
  createRingSystemSpace,
  createSmallWorld,
  createTopopolisSpace,
} from "../space.ts";
import type { Neighbourhood, Space, TopopolisSpace } from "../space.ts";
import { withValues } from "./frame.ts";
import type { Declaration, SpaceDeclaration } from "./frame.ts";
import type { SpaceSize } from "./types.ts";

/** The least size of an axis, in cells. */
const MIN_SIZE = 1;

/**
 * Whether a value names a neighbourhood.
 * @param value - Any parameter value.
 * @returns True for `"moore"` and `"von-neumann"`.
 */
function isNeighbourhood(value: ParameterValue | undefined): value is Neighbourhood {
  return value === "moore" || value === "von-neumann";
}

/**
 * What the size of an axis is for some values.
 * @param size - A number, a parameter or a function of the parameters.
 * @param values - The values of the world being built.
 * @returns The number, or the value the parameter has, which is not yet checked to be one.
 */
export function sizeOf(size: SpaceSize, values: Values): ParameterValue | undefined {
  if (typeof size === "number") {
    return size;
  }

  return typeof size === "function" ? size() : values[size.name];
}

/** The canonical geometry of a topopolis, which a declared topopolis takes with its own counts. */
const CANONICAL_RING = {
  braidRadiusAu: 0.08,
  orbitRadiusAu: 1,
  segmentLengthMiles: 560,
  strands: 3,
  tubeRadiusMiles: 56,
  twists: 2,
} as const;

/**
 * A count a space declares, for some values.
 * @param what - What it counts, for an error.
 * @param size - A number, a parameter or a function of the parameters.
 * @param values - The values of the world being built.
 * @returns The count.
 * @throws RangeError when it is not a whole number of at least 1.
 */
function wholeCount(what: string, size: SpaceSize, values: Values): number {
  const value = withValues(values, () => sizeOf(size, values));
  if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_SIZE) {
    throw new RangeError(
      `the ${what} is a whole number of at least ${String(MIN_SIZE)}, not ${String(value)}`,
    );
  }

  return value;
}

/**
 * Whether a space is a topopolis.
 * @param space - A space.
 * @returns True for a topopolis.
 */
function isTopopolis(space: Space | undefined): space is TopopolisSpace {
  return space !== undefined && "decode" in space && "dockSegment" in space;
}

/**
 * The space a tier declares, for some values.
 * @param given - The tier's space as declared.
 * @param world - The model's id, the values and seed of the world being built (a network's stream is derived from the seed), and the spaces of the tiers built so far, by index, which a ring system's ring is.
 * @returns The space and its axis sizes, which are empty for anything but a lattice.
 * @throws Error when the tier has no space.
 */
function spaceOf(
  given: SpaceDeclaration | undefined,
  world: Readonly<{ id: string; values: Values; seed: number; built: ReadonlyMap<number, Space> }>,
): { readonly space: Space; readonly sizes: readonly number[] } {
  const { built, id, seed, values } = world;
  if (given === undefined) {
    throw new Error(`${id} has no space: declare one with torus, bounded or space`);
  }
  if (given.shape === "continuous") {
    const length = (what: string, size: SpaceSize): number => {
      const value = withValues(values, () => sizeOf(size, values));
      if (typeof value !== "number") {
        throw new RangeError(`the ${what} of the continuous space is not a number`);
      }

      return value;
    };
    const dimensions = wholeCount("dimensions of the continuous space", given.dimensions, values);
    const extent = length("extent", given.extent);
    const wrap = typeof given.wrap === "function" ? withValues(values, given.wrap) : given.wrap;

    return {
      sizes: [],
      space: createContinuousSpace({
        axes: Array.from({ length: dimensions }, () => ({ extent, wrap })),
        bin: length("bin", given.bin),
      }),
    };
  }
  if (given.shape === "hex") {
    const wrap = typeof given.wrap === "function" ? withValues(values, given.wrap) : given.wrap;

    return {
      sizes: [],
      space: createHexLattice({
        columns: wholeCount("columns of the hexagonal lattice", given.columns, values),
        rows: wholeCount("rows of the hexagonal lattice", given.rows, values),
        wrapQ: wrap,
        wrapR: wrap,
      }),
    };
  }
  if (given.shape === "sphere") {
    return {
      sizes: [],
      space: createGeodesicSphere({
        frequency: wholeCount("frequency of the sphere", given.frequency, values),
      }),
    };
  }
  if (given.shape === "topopolis") {
    return {
      sizes: [],
      space: createTopopolisSpace({
        ...CANONICAL_RING,
        axialCells: wholeCount("axial cells of the topopolis", given.axial, values),
        circumferentialCells: wholeCount(
          "circumferential cells of the topopolis",
          given.circumferential,
          values,
        ),
        radialShells: wholeCount("shells of the topopolis", given.shells, values),
        segments: wholeCount("segments of the topopolis", given.segments, values),
      }),
    };
  }
  if (given.shape === "ringSystem") {
    const ring = built.get(given.ring);
    if (!isTopopolis(ring)) {
      throw new RangeError(`the ring of ${given.star} is not a topopolis`);
    }

    return {
      sizes: [],
      space: createRingSystemSpace({
        planets: given.bodies.map((body) => ({
          angularVelocityRadPerTick: body.speed,
          bodyKind: body.kind,
          initialAngleRad: body.angle,
          name: body.name,
          semiMajorAu: body.au,
          zAu: 0,
        })),
        ring,
        sectors: given.sectors,
        spin: given.spin,
        starName: given.star,
      }),
    };
  }
  if (given.shape === "smallWorld") {
    const count = (what: string, size: SpaceSize): number => {
      const value = withValues(values, () => sizeOf(size, values));
      if (typeof value !== "number") {
        throw new RangeError(`the ${what} of the network is not a number`);
      }

      return value;
    };

    return {
      sizes: [],
      space: createSmallWorld({
        nodes: count("nodes", given.nodes),
        reach: count("reach", given.reach),
        rewiring: count("rewiring", given.rewiring),
        seed: (seed ^ given.salt) >>> 0,
      }),
    };
  }
  const sizes = given.sizes.map((size) => {
    const value = withValues(values, () => sizeOf(size, values));
    if (typeof value !== "number") {
      throw new RangeError("a size of the space is not a number");
    }
    if (!Number.isInteger(value) || value < MIN_SIZE) {
      throw new RangeError(
        `a size of the space is a whole number of at least ${String(MIN_SIZE)}, not ${String(value)}`,
      );
    }

    return value;
  });
  const neighbourhood =
    typeof given.neighbourhood === "string"
      ? given.neighbourhood
      : values[given.neighbourhood.name];
  if (!isNeighbourhood(neighbourhood)) {
    throw new RangeError("the neighbourhood is neither moore nor von-neumann");
  }
  const wrap = typeof given.wrap === "function" ? withValues(values, given.wrap) : given.wrap;

  return {
    sizes,
    space: createCubicLattice(
      sizes.map((size) => ({ size, wrap })),
      neighbourhood,
    ),
  };
}

/**
 * The space of every tier, a ring system's after the ring it is built around.
 * @param declaration - The declaration.
 * @param values - The values of the world being built.
 * @param seed - The world's seed.
 * @returns Each tier's space and axis sizes, by index.
 */
export function tierSpacesOf(
  declaration: Readonly<Declaration>,
  values: Values,
  seed: number,
): readonly { readonly space: Space; readonly sizes: readonly number[] }[] {
  const built = new Map<number, Space>();
  const described = new Map<number, { readonly space: Space; readonly sizes: readonly number[] }>();
  const order = declaration.tiers
    .map((tier, index) => ({ index, tier }))
    .toSorted(
      (a, b) =>
        Number(a.tier.space?.shape === "ringSystem") - Number(b.tier.space?.shape === "ringSystem"),
    );
  for (const { index, tier } of order) {
    const space = spaceOf(tier.space, { built, id: declaration.id, seed, values });
    built.set(index, space.space);
    described.set(index, space);
  }

  return declaration.tiers.map((_tier, index) => {
    const space = described.get(index);
    if (space === undefined) {
      throw new Error(`tier ${String(index)} has no space`);
    }

    return space;
  });
}
