/** The tick a failing rule starts to fail at, so its world is built, drawn and stepped before then. */
export const FAILS_AFTER = 2;

/** The side of the lattice of a failing model, in cells. */
export const FAILING_SIDE = 4;

/** The heading of a failing model's page: the comment over its program. */
export const FAILING_TITLE = "Grass that is grazed by the cows on it";

/** Where a model of {@link failingModel} fails: in its rule, in a routine its rule calls, or in its setup. */
export type FailingPlace = "routine" | "rule" | "setup";

/** The step that fails in each place, as the TypeScript view prints it. The routine's call is not the last thing it does, since an engine with proper tail calls takes a routine off the stack as it makes that one. */
export const FAILING_STEPS: Readonly<Record<FailingPlace, string>> = {
  routine: "itemAt(seen, index) + 1",
  rule: "let found = pick(me.occupants(cow));",
  setup: "let stray = pick(cow.all());",
};

/**
 * A model of the block dialect, as its TypeScript view prints it, that fails as it runs: something is picked from an empty list, or read past a list's end, which no check of the document can see.
 * @param place - Where it fails.
 * @param before - How many rules that do nothing stand before the one that fails, which put it far down the program.
 * @returns The program.
 */
export function failingModel(place: FailingPlace, before = 0): string {
  const setup =
    place === "setup"
      ? [`  ${FAILING_STEPS.setup}`, "  stray.set(cow.energy, 2);"]
      : ["  for (const c of cell.all()) {", "    c.set(cell.grass, 1);", "  }"];
  const rule =
    place === "routine"
      ? ["    me.set(cell.grass, seen_at(0));"]
      : [`    ${FAILING_STEPS.rule}`, "    me.set(cell.grass, found.energy);"];

  return [
    'import { f64, itemAt, model, pick, tick, u8 } from "@mearman/motes-wasm/model";',
    "",
    `// ${FAILING_TITLE}.`,
    'const grazing = model("grazing");',
    `grazing.torus([${String(FAILING_SIDE)}, ${String(FAILING_SIDE)}], "moore");`,
    'const cell = grazing.patches("cell", { grass: u8(0) });',
    'const cow = grazing.agents("cow", { energy: f64(1) });',
    "// A number seen before.",
    "function seen_at(index: number): number {",
    "  let seen: number[] = [];",
    `  return ${FAILING_STEPS.routine};`,
    "}",
    "grazing.setup(0x1, () => {",
    ...setup,
    "});",
    'grazing.rule("grow", cell, "synchronous", (me) => {',
    "  me.set(cell.grass, 1);",
    "});",
    ...Array.from({ length: before }, (_, index) => [
      `grazing.rule("rest${String(index)}", cell, "synchronous", (me) => {`,
      "});",
    ]).flat(),
    'grazing.rule("graze", cell, "synchronous", (me) => {',
    `  if (tick() >= ${String(FAILS_AFTER)}) {`,
    ...rule,
    "  }",
    "});",
    'grazing.metric("grass", () => tick());',
    'grazing.layer(cell.grass, "Grass", "binary", [0, 1]);',
    "export const build = grazing.build;",
    "",
  ].join("\n");
}
