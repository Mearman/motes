import { cellsWithin } from "../space.ts";
import { checkedCell, current, kindOf, spaceOf, spendWork } from "./frame.ts";
import type { Declaration, KindDeclaration } from "./frame.ts";
import type {
  AgentKind,
  FieldRef,
  Fields,
  KindRef,
  Mote,
  MoteList,
  MoteReference,
} from "./types.ts";

const KIND = Symbol("kind");
const SLOT = Symbol("slot");
const FIRST_INDEX = 0;
const EMPTY_LENGTH = 0;
const UNIT = 1;

/** A mote of one kind in one slot, as a rule, the setup or a metric sees it. A subclass per kind defines the kind's fields as read-only properties. */
export class MoteHandle {
  readonly [KIND]: string;

  readonly [SLOT]: number;

  constructor(kind: string, slot: number) {
    this[KIND] = kind;
    this[SLOT] = slot;
  }

  get slot(): number {
    return this[SLOT];
  }

  get position(): readonly number[] {
    const frame = current();
    const kind = kindOf(frame.declaration, this[KIND]);

    return kind.anchored
      ? spaceOf(frame, kind).centreOf(this[SLOT])
      : frame.access.position(this[KIND], this[SLOT]);
  }

  get cell(): Mote<Fields> {
    const { declaration } = current();
    const own = kindOf(declaration, this[KIND]);
    if (own.anchored) {
      return moteOf(this, own.fields);
    }
    const cell = cellOfHandle(this);
    const patches = [...declaration.kinds.values()].filter(
      (kind) => kind.anchored && kind.tier === own.tier,
    );
    const [only] = patches;
    if (only === undefined || patches.length !== UNIT) {
      throw new Error("cell needs a tier with exactly one patch kind: use PatchKind.at(slot)");
    }

    return moteOf(handleOf(declaration, only.name, cell), only.fields);
  }

  set(field: FieldRef, value: number): void {
    if (field.kind !== this[KIND]) {
      throw new RangeError(`${field.kind}.${field.field} is not a field of a ${this[KIND]}`);
    }
    current().access.write(field.kind, this[SLOT], field.field, value);
  }

  neighbours(): MoteList<Fields> {
    const frame = current();
    const { declaration } = frame;
    const kind = this.#patch(declaration);

    const cells = Array.from(spaceOf(frame, kind).neighbours(this[SLOT]));
    spendWork(cells.length);

    return listOf(cells.map((cell) => moteOf(handleOf(declaration, kind.name, cell), kind.fields)));
  }

  within(radius: number): MoteList<Fields> {
    const frame = current();
    const { declaration } = frame;
    const kind = this.#patch(declaration);

    const cells = cellsWithin(spaceOf(frame, kind), this[SLOT], radius);
    spendWork(cells.length);

    return listOf(cells.map((cell) => moteOf(handleOf(declaration, kind.name, cell), kind.fields)));
  }

  near<F extends Fields>(kind: AgentKind<F>, radius: number): MoteList<F> {
    const { access, declaration } = current();
    const { fields } = kindOf(declaration, kind.name);

    const slots = access.near(kind.name, this.position, radius);
    spendWork(slots.length);

    return listOf(slots.map((slot) => moteOf<F>(handleOf(declaration, kind.name, slot), fields)));
  }

  occupants<F extends Fields>(kind: AgentKind<F>): MoteList<F> {
    const { access, declaration } = current();
    this.#patch(declaration);
    const { fields } = kindOf(declaration, kind.name);

    const slots = access.occupants(kind.name, this[SLOT]);
    spendWork(slots.length);

    return listOf(slots.map((slot) => moteOf<F>(handleOf(declaration, kind.name, slot), fields)));
  }

  count(kind: KindRef): number {
    const { access, declaration } = current();
    this.#patch(declaration);

    return access.occupants(kind.name, this[SLOT]).length;
  }

  first<F extends Fields>(kind: AgentKind<F>): Mote<F> | undefined {
    return this.occupants(kind).at(FIRST_INDEX);
  }

  firstOccupant<F extends Fields>(kind: AgentKind<F>): Mote<F> {
    const found = this.first(kind);
    if (found === undefined) {
      throw new RangeError(`there is no ${kind.name} on the patch in slot ${String(this[SLOT])}`);
    }

    return found;
  }

  die(): void {
    current().access.kill(this[KIND], this[SLOT]);
  }

  moveTo(target: MoteReference | readonly number[]): void {
    const { access, space } = current();
    access.moveTo(this[KIND], this[SLOT], isPoint(target) ? target : space.centreOf(target.slot));
  }

  penDown(): void {
    current().access.pen(this[KIND], this[SLOT], { to: "down" });
  }

  penUp(): void {
    current().access.pen(this[KIND], this[SLOT], { to: "up" });
  }

  setPenColour(colour: number): void {
    current().access.pen(this[KIND], this[SLOT], { colour, to: "colour" });
  }

  setPenWidth(width: number): void {
    current().access.pen(this[KIND], this[SLOT], { to: "width", width });
  }

  clearDrawing(): void {
    current().access.pen(this[KIND], this[SLOT], { to: "clear" });
  }

  /**
   * Checks the mote is a patch.
   * @param declaration - The model's declaration.
   * @returns Its kind.
   * @throws Error for a free mote.
   */
  #patch(declaration: Readonly<Declaration>): KindDeclaration {
    const kind = kindOf(declaration, this[KIND]);
    if (!kind.anchored) {
      throw new Error(`${kind.name} is a free kind: use its cell for the members of a patch`);
    }

    return kind;
  }
}

/**
 * The cell a mote of the running world is in, in the space of its own kind's tier, whichever tier the callback acts in: a patch's is its slot, never looked up from its position, since the bodies of a star system can share one, and a free mote's is the cell containing its position.
 * @param mote - The mote.
 * @returns The cell's index.
 * @throws RangeError for a free mote outside the space, or a patch in a slot the space has no cell for.
 */
export function cellOfHandle(mote: MoteHandle): number {
  const frame = current();
  const kind = kindOf(frame.declaration, mote[KIND]);
  const space = spaceOf(frame, kind);
  if (kind.anchored) {
    return checkedCell(mote[SLOT], space);
  }
  const cell = space.cellContaining(frame.access.position(kind.name, mote[SLOT]));
  if (cell === undefined) {
    throw new RangeError(`the ${kind.name} in slot ${String(mote[SLOT])} is outside the space`);
  }

  return cell;
}

/**
 * Which mote a value is, for a reader of what a callback computed, which holds motes among numbers and lists.
 * @param value - Any value of a callback.
 * @returns The mote's kind and slot, or undefined for a value that is not a mote of a world.
 */
export function moteIdentity(
  value: unknown,
): { readonly kind: string; readonly slot: number } | undefined {
  return value instanceof MoteHandle ? { kind: value[KIND], slot: value[SLOT] } : undefined;
}

/**
 * The kind of a mote of the running world and the cell it is in, in the space of its kind's tier.
 * @param mote - The mote.
 * @returns The kind and the cell.
 * @throws Error for something that is not a mote of a world, and outside a callback.
 */
export function placeOfMote(mote: unknown): {
  readonly cell: number;
  readonly kind: KindDeclaration;
} {
  if (!(mote instanceof MoteHandle)) {
    throw new Error("only a mote of a world is in a cell");
  }

  return { cell: cellOfHandle(mote), kind: kindOf(current().declaration, mote[KIND]) };
}

/** A handle class: `new` makes the handle of a mote. */
export type HandleClass = new (kind: string, slot: number) => MoteHandle;

/**
 * Whether a target of `moveTo` or `spawn` is a point rather than a patch.
 * @param target - A patch or a point.
 * @returns True for a point.
 */
export function isPoint(target: MoteReference | readonly number[]): target is readonly number[] {
  return Array.isArray(target);
}

const fieldKeysCache = new WeakMap<Fields, readonly string[]>();

/**
 * Whether a handle has every field of its kind as a property, which its class defines, so it is the kind's mote.
 * @param handle - A handle.
 * @param fields - The fields of the handle's kind.
 * @returns True when every field is a property of the handle.
 */
function hasFields<F extends Fields>(
  handle: MoteHandle,
  fields: Fields,
): handle is MoteHandle & Mote<F> {
  let keys = fieldKeysCache.get(fields);
  if (keys === undefined) {
    keys = Object.keys(fields);
    fieldKeysCache.set(fields, keys);
  }

  return keys.every((field) => field in handle);
}

/**
 * A handle as the mote of its kind.
 * @param handle - A handle of a kind with these fields.
 * @param fields - The kind's fields.
 * @returns The mote.
 * @throws Error when the handle lacks a field, which its class always defines.
 */
export function moteOf<F extends Fields>(handle: MoteHandle, fields: Fields): Mote<F> {
  if (!hasFields<F>(handle, fields)) {
    throw new Error("a mote handle lacks a field of its kind");
  }

  return handle;
}

/**
 * The handle class of a kind: a handle with a read-only property for each field.
 * @param kind - The kind.
 * @returns The class.
 */
function fieldClass(kind: Readonly<KindDeclaration>): HandleClass {
  class KindHandle extends MoteHandle {}
  for (const field of Object.keys(kind.fields)) {
    Object.defineProperty(KindHandle.prototype, field, {
      get(this: MoteHandle): number {
        return current().access.read(kind.name, this[SLOT], field);
      },
    });
  }

  return KindHandle;
}

/**
 * The handle of a mote.
 * @param declaration - The model's declaration.
 * @param kind - The kind's name.
 * @param slot - The slot.
 * @returns The handle.
 */
export function handleOf(
  declaration: Readonly<Declaration>,
  kind: string,
  slot: number,
): MoteHandle {
  let handle = declaration.handles.get(kind);
  if (handle === undefined) {
    handle = fieldClass(kindOf(declaration, kind));
    declaration.handles.set(kind, handle);
  }

  return new handle(kind, slot);
}

/** A list of motes. */
class MoteListImpl<F extends Fields> implements MoteList<F> {
  readonly #items: readonly Mote<F>[];

  constructor(items: readonly Mote<F>[]) {
    this.#items = items;
  }

  get length(): number {
    return this.#items.length;
  }

  [Symbol.iterator](): Iterator<Mote<F>> {
    return this.#items[Symbol.iterator]();
  }

  at(index: number): Mote<F> | undefined {
    return this.#items.at(index);
  }

  sum(field: FieldRef): number {
    const { access } = current();
    let sum = EMPTY_LENGTH;
    for (const item of this.#items) {
      sum += access.read(field.kind, item.slot, field.field);
    }

    return sum;
  }

  countWhere(field: FieldRef, value: number): number {
    const { access } = current();
    let matching = EMPTY_LENGTH;
    for (const item of this.#items) {
      if (access.read(field.kind, item.slot, field.field) === value) {
        matching += UNIT;
      }
    }

    return matching;
  }

  best(field: FieldRef): MoteList<F> {
    const { access } = current();
    let greatest = Number.NEGATIVE_INFINITY;
    let best: Mote<F>[] = [];
    for (const item of this.#items) {
      const value = access.read(field.kind, item.slot, field.field);
      if (value > greatest) {
        greatest = value;
        best = [item];
      } else if (value === greatest) {
        best.push(item);
      }
    }

    return new MoteListImpl(best);
  }
}

/**
 * A list of motes.
 * @param items - The motes.
 * @returns The list.
 */
export function listOf<F extends Fields>(items: readonly Mote<F>[]): MoteList<F> {
  return new MoteListImpl(items);
}
