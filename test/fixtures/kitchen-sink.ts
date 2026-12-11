/** Module docs. */
import def, { a as b, type T } from "mod";
import * as ns from "ns";
import json from "./data.json" with { type: "json" };
import legacy from "./legacy.json" assert { type: "json" };

export * from "x";
export * as y from "y";
export { b as c };
export default class Widget<T extends object = {}> extends Base<T> implements I, J {
  static #count = 0;

  declare readonly field?: string;

  static { Widget.#count++; }

  @decorate({ a: 1 }) accessor value = 1;

  constructor(private readonly p: number, public q?: string, ...rest: readonly number[]) { super(); }

  get size(): number { return this.#size; }

  set size(v) { this.#size = v; }

  async *items<U>(this: Widget<T>, x: U): AsyncGenerator<U, void, unknown> { yield* [x]; }

  [key: string]: unknown;
  protected abstract override m?(): void;
}
abstract class A { abstract x: number; ; }
interface Variance<in I, out O, in out IO> {}
import defer * as lazy from "lazy";

type Asserted = typeof import("m", { assert: { type: "json" } });
interface I<T> extends J<T>, K { (x: number): string; new (x: number): I<T>; readonly [i: number]: T; m?: <U>(u: U) => void; get g(): number; set g(v: number); }
type Cond<T> = T extends (infer U)[] ? U : T extends string ? `pre-${T}-post` : never;
type Mapped = { readonly [K in keyof T as `get${Capitalize<K & string>}`]?: () => T[K] };
type Fn = (this: void, ...args: readonly [a: number, b?: string, ...c: boolean[]]) => asserts args is [number];
type Ctor = abstract new () => object;
type Q = typeof import("m", { with: { "resolution-mode": "import" } });
type L = unique symbol | 1n | -1 | "s" | true | null | undefined | void | never | unknown | any | object;
enum E { A = 1, B = A << 1, C = "c".length }
declare const enum CE { X }
declare module "m" { export const v: number; }
declare global { interface Window { w: number } }
namespace N.M { export namespace Inner { export const z = 1; } }
import eq = require("eq");
export = eq;
export as namespace UMD;
function over(a: string): void;
function over(a: number): void;
function over(a: any): void {}
function* gen() { const x = yield 1;

 return x; }
async function af() { for await (const v of src) { await v; } }
const arrow = async <T,>(x: T): Promise<T> => x;
const obj = { a, b: 1, [c]: 2, ...d, get e() { return 1; }, set e(v) {}, f() {}, async *g() {} };
const [p, , q = 1, ...r] = arr;
const { s, t: { u }, ...v } = obj;
const big = 10n ** 2n, hex = 0xff, oct = 0o7, bin = 0b1, num = 1_000.5e-3, re = /ab+c/gi.test(`x${y}znested 1`);
label: for (let i = 0, j = 1; i < 10; i++, j--) { if (i) continue label; else break label; }
for (const k in o) {} for (const k of o) {} while (x) {} do { } while (x);
switch (x) { case 1: case 2: break; default: throw new Error("e"); }
try { risky(); } catch { } finally { done(); }
try { } catch (e: unknown) { }
if (a?.b?.[c]?.(d) ?? e) { } else if (f) { }
x %= 1; x <<= 1; x >>= 1; x &= 1; x ||= 1; x &&= 2; x ??= 3; x **= 2; x >>>= 1;
const t1 = typeof x === "string" ? (x as string) : <string>x!;
const t2 = obj satisfies Record<string, unknown> as const;
const tagged = tag`a${1}b`;
const nu = new Foo<number>;
const dyn = await import("dyn");
using res = acquire(); await using ares = acquireAsync();
void 0, delete o.p, !x, ~x, -x, +x, ++x, x--;
with (o) { }
debugger;
// line comment
/* block */ export {};
