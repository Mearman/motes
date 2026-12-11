import { describe, expect, it } from "vitest";
import patterns from "./fixtures/life-patterns.json" with { type: "json" };
import { instantiate, life } from "../src/models/index.ts";
import type { ModelInstance } from "../src/models/index.ts";

const SIDE = 8;
const SEED = 3;
const GLIDER_PERIOD = 4;
const DISPLACEMENT = 1;
const PERIOD_TWO = 2;

function empty(): ModelInstance {
  return instantiate(life, { density: 0, size: SIDE }, SEED);
}

function place(instance: ModelInstance, cells: readonly (readonly number[])[]): void {
  for (const [x = 0, y = 0] of cells) {
    instance.world.write("cell", x + y * SIDE, "alive", 1);
  }
}

function livingCells(instance: ModelInstance): string[] {
  const found: string[] = [];
  for (let cell = 0; cell < SIDE * SIDE; cell++) {
    if (instance.world.read("cell", cell, "alive") === 1) {
      found.push(`${String(cell % SIDE)},${String(Math.floor(cell / SIDE))}`);
    }
  }

  return found;
}

const { blinker: BLINKER, block: BLOCK, glider: GLIDER } = patterns;

describe("life", () => {
  it("keeps a block still", () => {
    const instance = empty();
    place(instance, BLOCK);
    const before = livingCells(instance);
    instance.world.run(PERIOD_TWO);
    expect(livingCells(instance)).toEqual(before);
  });

  it("flips a blinker every tick and returns after two", () => {
    const instance = empty();
    place(instance, BLINKER);
    const start = livingCells(instance);
    instance.world.step();
    expect(livingCells(instance)).not.toEqual(start);
    expect(livingCells(instance)).toHaveLength(BLINKER.length);
    instance.world.step();
    expect(livingCells(instance)).toEqual(start);
  });

  it("moves a glider one cell diagonally every four ticks", () => {
    const instance = empty();
    place(instance, GLIDER);
    instance.world.run(GLIDER_PERIOD);
    const moved = new Set(
      GLIDER.map(([x = 0, y = 0]) => `${String(x + DISPLACEMENT)},${String(y + DISPLACEMENT)}`),
    );
    expect(new Set(livingCells(instance))).toEqual(moved);
  });

  it("reports the number and share of living cells", () => {
    const instance = empty();
    place(instance, BLOCK);
    expect(instance.metrics()).toEqual({
      alive: BLOCK.length,
      density: BLOCK.length / (SIDE * SIDE),
    });
  });
});
