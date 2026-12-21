import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ParameterSpec, ParameterValue, Values } from "@mearman/motes-wasm";
import { spaceShape } from "../../src/web/index.ts";

/** A parameter one of whose values rebuilds a model's world on another space than its defaults give: another number of axes or cells along one, another number of coordinates per point, another kind of space, or another number of cells. */
export interface ShapeParameter {
  readonly parameter: string;
  /** The values that change the space: of a number, its declared minimum, maximum or both, lowest first; of a choice, every choice that does, in its order. */
  readonly values: readonly ParameterValue[];
}

/** A registered model with parameters that change its space. */
export interface ShapeChange {
  readonly model: string;
  readonly title: string;
  /** Its parameters that change the space, in declaration order; never empty. */
  readonly parameters: readonly ShapeParameter[];
}

/** A run whose snapshot digest the command line wrote for the viewer's check of a rebuilt world (`app/test/fixtures/cli/parameter-shape.json`). */
export interface ShapeRun {
  readonly model: string;
  /** Values over the model's defaults: one parameter at one of its values, or none for the defaults. */
  readonly values: Values;
  readonly seed: number;
  readonly ticks: number;
}

/** A run of {@link ShapeRun} with the digest `motes digest` printed for it. */
export interface ShapeDigest extends ShapeRun {
  readonly digest: string;
}

/** The command line's digests of the rebuilt worlds, written by `scripts/parameter-shape-digests.ts` and held to the binary by `crates/motes-cli/tests/cli/parameter_shape.rs`. */
export const SHAPE_DIGESTS_FILE = join(
  import.meta.dirname,
  "..",
  "..",
  "app",
  "test",
  "fixtures",
  "cli",
  "parameter-shape.json",
);

const SHAPE_DIGESTS = z.array(
  z
    .object({
      digest: z.string().regex(/^[0-9a-f]{16}$/u),
      model: z.string(),
      seed: z.number().int().nonnegative(),
      ticks: z.number().int().nonnegative(),
      values: z.record(z.string(), z.union([z.number(), z.string()])),
    })
    .strict(),
);

/**
 * Reads the command line's digests of the rebuilt worlds.
 * @returns Each run with its digest, in the order {@link shapeRuns} gives.
 * @throws Error when the file is not a list of runs with digests.
 */
export function readShapeDigests(): ShapeDigest[] {
  return SHAPE_DIGESTS.parse(JSON.parse(readFileSync(SHAPE_DIGESTS_FILE, "utf8")));
}

/** The seed the worlds are built with to read their spaces; a model's space follows its parameters, never its seed. */
const SEED = 1;

/** The seed the viewer opens a model with when its link gives none (`DEFAULT_SEED` of `app/src/viewer-state.ts`), which the rebuilt worlds keep. */
export const SHAPE_SEED = 1;

/** The ticks a rebuilt world is stepped in the viewer's check: enough that it has run, few enough that the largest space a parameter allows steps quickly. */
export const SHAPE_TICKS = 2;

/**
 * The space of a registered model's world.
 * @param model - The model's id.
 * @param values - Values over its defaults.
 * @returns Its kind, coordinates per point, cells along each lattice axis and number of cells, as JSON to compare.
 */
function spaceOf(model: string, values: Values): string {
  using world = createModelWorld(model, values, SEED);

  return JSON.stringify([spaceShape(world), world.space().cellCount]);
}

/**
 * The values of a parameter tried: a number's bounds, which reach the fewest and the most cells, or every choice.
 * @param spec - The parameter's declaration.
 * @returns The values.
 */
function candidates(spec: ParameterSpec): readonly ParameterValue[] {
  return spec.kind === "choice" ? spec.choices : [spec.min, spec.max];
}

/**
 * Every registered model with a parameter that has a value (a number's declared minimum or maximum, or any choice) giving the world another space than its defaults do, read from the engine rather than listed, so a model or parameter added later is checked too.
 * @returns The models in the registry's order, each with those parameters.
 */
export function shapeChanges(): ShapeChange[] {
  return listModels().flatMap(({ id, parameters, title }) => {
    const defaults = spaceOf(id, {});
    const changing = Object.entries(parameters).flatMap(([parameter, spec]) => {
      const values = candidates(spec).filter(
        (value) => spaceOf(id, { [parameter]: value }) !== defaults,
      );

      return values.length === 0 ? [] : [{ parameter, values }];
    });

    return changing.length === 0 ? [] : [{ model: id, parameters: changing, title }];
  });
}

/**
 * The runs the viewer's check of rebuilt worlds compares with the command line: for each model of {@link shapeChanges}, its defaults and each value that changes its space, at the viewer's seed, built and stepped to {@link SHAPE_TICKS}.
 * @param changes - The models and parameters that change their spaces.
 * @returns The runs, a model's defaults first, then its parameters' values in order, each at tick 0 and then at {@link SHAPE_TICKS}.
 */
export function shapeRuns(changes: readonly ShapeChange[]): ShapeRun[] {
  return changes.flatMap(({ model, parameters }) =>
    [
      {},
      ...parameters.flatMap(({ parameter, values }) =>
        values.map((value): Values => ({ [parameter]: value })),
      ),
    ].flatMap((values) =>
      [0, SHAPE_TICKS].map((ticks) => ({ model, seed: SHAPE_SEED, ticks, values })),
    ),
  );
}
