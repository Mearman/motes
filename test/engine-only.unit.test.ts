import { describe, expect, it } from "vitest";
import {
  ENGINE_PACKAGE,
  engineViolations,
  hostLayerSources,
  hostLayerViolations,
  surfaceFiles,
} from "./support/engine-only.ts";

describe("the engine surface (src/core, src/models, src/search)", () => {
  it("holds TypeScript and model documents and nothing else", () => {
    expect(surfaceFiles().foreign).toEqual([]);
  });

  it("holds no implementation of the engine, only the WebAssembly engine's re-exports", () => {
    const { sources } = surfaceFiles();
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.flatMap((source) => engineViolations(source))).toEqual([]);
  });

  it("re-exports the engine and the search from the WebAssembly package, which carries the Rust library", () => {
    const entries = surfaceFiles().sources.filter((source) =>
      /^src\/(core|search)\/index\.ts$/u.test(source.path),
    );
    expect(entries).toHaveLength(2);
    for (const source of entries) {
      expect(source.text).toContain(`from "${ENGINE_PACKAGE}"`);
    }
  });
});

describe("the engine-only analysis", () => {
  const flagged = (text: string): string[] => engineViolations({ path: "src/core/x.ts", text });

  it("accepts re-exports, type declarations and a lookup over the engine's registry", () => {
    expect(
      flagged(
        [
          'import { listModels } from "@mearman/motes-wasm";',
          'export { createWorld } from "@mearman/motes-wasm";',
          'export type { Values } from "@mearman/motes-wasm";',
          'export { thing } from "./sibling.ts";',
          "export const models = listModels();",
          "export function byId(id: string) {",
          "  const found = models.find((model) => model.id === id);",
          "  if (found === undefined) {",
          '    throw new RangeError("none");',
          "  }",
          "  return found;",
          "}",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it.each([
    ["a random stream class", "export class Rng { next(): number { return 4; } }"],
    ["a class expression", "export const Rng = class { next(): number { return 4; } };"],
    ["a for loop", "export function fill(n: number) { for (let i = 0; i < n; i = n) { n = i; } }"],
    ["a while loop", "export function spin() { while (Math.random() > 1) { break; } }"],
    ["a generator", "export function* cells() { yield 1; }"],
    ["multiplication", "export const scaled = (x: number) => x * 3;"],
    ["a bit operation", "export const mixed = (x: number) => x ^ 0x9e3779b9;"],
    ["a compound assignment", "export function bump(x: { n: number }) { x.n += 1; }"],
    ["an increment", "export function bump(x: { n: number }) { x.n++; }"],
    ["a typed array", "export const state = new Uint32Array(4);"],
    ["a map of its own", "export const cells = new Map<number, number>();"],
    ["an import of another implementation", 'import { createRng } from "../web/agents.ts";'],
    ["a re-export of a package", 'export { z } from "zod";'],
    ["a default export", "export default 4;"],
  ])("flags %s", (_name, text) => {
    expect(flagged(text)).not.toEqual([]);
  });
});

describe("the host layer over the engine (packages/motes-wasm/src, the model API among it)", () => {
  it("imports only its own modules, takes every draw and transcendental from the engine, and uses only exactly rounded host maths", () => {
    const sources = hostLayerSources();
    expect(sources.some((source) => source.path.startsWith("packages/motes-wasm/src/model/"))).toBe(
      true,
    );
    expect(sources.flatMap((source) => hostLayerViolations(source))).toEqual([]);
  });
});

describe("the host layer analysis", () => {
  const flagged = (text: string): string[] =>
    hostLayerViolations({ path: "packages/motes-wasm/src/model/x.ts", text });

  it("accepts its own modules, exactly rounded maths and members that share a global's name", () => {
    expect(
      flagged(
        [
          'import { cos } from "../functions.ts";',
          'import { current } from "./frame.ts";',
          "export const f = (x: number) => Math.floor(Math.sqrt(Math.abs(x)) + cos(x));",
          "export const timing = { performance: 1, Date: 2 };",
          "export const read = (value: { Math: number }) => value.Math;",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it.each([
    ["a transcendental of the host", "export const f = (x: number) => Math.sin(x);"],
    ["the host's random stream", "export const f = () => Math.random();"],
    ["exponentiation", "export const f = (x: number) => x ** 0.5;"],
    ["an exponentiating assignment", "export function f(x: { n: number }) { x.n **= 2; }"],
    ["Math passed whole", "export const maths = Math;"],
    ["a clock", "export const now = () => Date.now();"],
    ["an entropy source", "export const bytes = crypto.getRandomValues(new Uint8Array(4));"],
    ["a package", 'import { z } from "zod";'],
    ["a module outside the package", 'import { createRng } from "../../../../src/web/agents.ts";'],
  ])("flags %s", (_name, text) => {
    expect(flagged(text)).not.toEqual([]);
  });
});
