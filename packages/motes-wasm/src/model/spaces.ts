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
import { asCallback } from "./callbacks.ts";
import { DeclaredConstant, numberOf } from "./constants.ts";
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
 * A number a space declares, for some values.
 * @param what - What it is, for an error.
 * @param size - A number, a parameter, a constant or a function of the parameters.
 * @param values - The values of the world being built.
 * @returns The number.
 * @throws RangeError when it is not a number.
 */
function numberFor(what: string, size: SpaceSize, values: Values): number {
  const value = withValues(values, () => numberOf(size, values));
  if (typeof value !== "number") {
    throw new RangeError(`${what} is not a number`);
  }

  return value;
}

/**
 * A size a space declares, for some values. One a constant gives is refused as that constant's fault and by its name, since what is wrong is written there and not at the space.
 * @param what - What it is the size of, starting the error's sentence.
 * @param size - A number, a parameter, a constant or a function of the parameters.
 * @param values - The values of the world being built.
 * @returns The size.
 * @throws RangeError when it is not a whole number of at least 1.
 */
function wholeSize(what: string, size: SpaceSize, values: Values): number {
  const value = numberFor(what, size, values);
  if (Number.isInteger(value) && value >= MIN_SIZE) {
    return value;
  }
  const rule = `${what} is a whole number of at least ${String(MIN_SIZE)}`;
  if (size instanceof DeclaredConstant) {
    const { name } = size;

    return asCallback({ name, role: "constant" }, () => {
      throw new RangeError(`${rule}, and the constant ${name} is ${String(value)}`);
    });
  }

  throw new RangeError(`${rule}, not ${String(value)}`);
}

/**
 * Whether a space is a topopolis.
 * @param space - A space.
 * @returns True for a topopolis.
 */
export function isTopopolis(space: Space | undefined): space is TopopolisSpace {
  return space !== undefined && "decode" in space && "dockSegment" in space;
}

/**
 * The space a tier declares, for some values.
 * @param given - The tier's space as declared.
 * @param world - The model's id, the values and seed of the world being built (a network's stream is derived from the seed), and the spaces of the tiers built so far, by index, which a ring system's ring is.
 * @returns The space.
 * @throws Error when the tier has no space.
 */
function spaceOf(
  given: SpaceDeclaration | undefined,
  world: Readonly<{ id: string; values: Values; seed: number; built: ReadonlyMap<number, Space> }>,
): Space {
  const { built, id, seed, values } = world;
  if (given === undefined) {
    throw new Error(`${id} has no space: declare one with torus, bounded or space`);
  }
  if (given.shape === "continuous") {
    const length = (what: string, size: SpaceSize): number =>
      numberFor(`the ${what} of the continuous space`, size, values);
    const dimensions = wholeSize(
      "the dimensions of the continuous space",
      given.dimensions,
      values,
    );
    const extent = length("extent", given.extent);
    const wrap = typeof given.wrap === "function" ? withValues(values, given.wrap) : given.wrap;

    return createContinuousSpace({
      axes: Array.from({ length: dimensions }, () => ({ extent, wrap })),
      bin: length("bin", given.bin),
    });
  }
  if (given.shape === "hex") {
    const wrap = typeof given.wrap === "function" ? withValues(values, given.wrap) : given.wrap;

    return createHexLattice({
      columns: wholeSize("the columns of the hexagonal lattice", given.columns, values),
      rows: wholeSize("the rows of the hexagonal lattice", given.rows, values),
      wrapQ: wrap,
      wrapR: wrap,
    });
  }
  if (given.shape === "sphere") {
    return createGeodesicSphere({
      frequency: wholeSize("the frequency of the sphere", given.frequency, values),
    });
  }
  if (given.shape === "topopolis") {
    return createTopopolisSpace({
      ...CANONICAL_RING,
      axialCells: wholeSize("the axial cells of the topopolis", given.axial, values),
      circumferentialCells: wholeSize(
        "the circumferential cells of the topopolis",
        given.circumferential,
        values,
      ),
      radialShells: wholeSize("the shells of the topopolis", given.shells, values),
      segments: wholeSize("the segments of the topopolis", given.segments, values),
    });
  }
  if (given.shape === "ringSystem") {
    const ring = built.get(given.ring);
    if (!isTopopolis(ring)) {
      throw new RangeError(`the ring of ${given.star} is not a topopolis`);
    }

    return createRingSystemSpace({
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
    });
  }
  if (given.shape === "smallWorld") {
    const count = (what: string, size: SpaceSize): number =>
      numberFor(`the ${what} of the network`, size, values);

    return createSmallWorld({
      nodes: count("nodes", given.nodes),
      reach: count("reach", given.reach),
      rewiring: count("rewiring", given.rewiring),
      seed: (seed ^ given.salt) >>> 0,
    });
  }
  const sizes = given.sizes.map((size) => wholeSize("a size of the space", size, values));
  const neighbourhood =
    typeof given.neighbourhood === "string"
      ? given.neighbourhood
      : values[given.neighbourhood.name];
  if (!isNeighbourhood(neighbourhood)) {
    throw new RangeError("the neighbourhood is neither moore nor von-neumann");
  }
  const wrap = typeof given.wrap === "function" ? withValues(values, given.wrap) : given.wrap;

  return createCubicLattice(
    sizes.map((size) => ({ size, wrap })),
    neighbourhood,
  );
}

/**
 * The space of every tier, a ring system's after the ring it is built around.
 * @param declaration - The declaration.
 * @param values - The values of the world being built.
 * @param seed - The world's seed.
 * @returns Each tier's space, by index.
 */
export function tierSpacesOf(
  declaration: Readonly<Declaration>,
  values: Values,
  seed: number,
): readonly Space[] {
  const built = new Map<number, Space>();
  const order = declaration.tiers
    .map((tier, index) => ({ index, tier }))
    .toSorted(
      (a, b) =>
        Number(a.tier.space?.shape === "ringSystem") - Number(b.tier.space?.shape === "ringSystem"),
    );
  for (const { index, tier } of order) {
    built.set(
      index,
      asCallback({ role: "space", tier: tier.name }, () =>
        spaceOf(tier.space, { built, id: declaration.id, seed, values }),
      ),
    );
  }

  return declaration.tiers.map((_tier, index) => {
    const space = built.get(index);
    if (space === undefined) {
      throw new Error(`tier ${String(index)} has no space`);
    }

    return space;
  });
}
