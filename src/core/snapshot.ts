import type { Column } from "./kind.ts";
import type { RngState } from "./rng.ts";
import type { KindStore } from "./store.ts";

const MAGIC = 0x4d4f5445;
const FORMAT_VERSION = 2;
/** Header layout in 32-bit words: magic, version, tick (2 words), generator state (4), next id (2), kind count. */
const HEADER_WORDS = 11;
const TICK_WORD = 2;
const RNG_WORD = 4;
const RNG_WORD_COUNT = 4;
const NEXT_ID_WORD = 8;
const KIND_COUNT_WORD = 10;
const WORD_BYTES = Uint32Array.BYTES_PER_ELEMENT;
const DOUBLE_BYTES = Float64Array.BYTES_PER_ELEMENT;

// The arrays are copied as raw bytes, so their byte order must be the format's: little-endian, as on every browser and Node platform.
if (new Uint8Array(Uint32Array.of(1).buffer)[0] !== 1) {
  throw new Error("snapshots require a little-endian platform");
}

/**
 * The evolving state a snapshot holds besides the per-kind storage.
 */
export interface SnapshotHeader {
  readonly tick: number;
  readonly rng: RngState;
  readonly nextId: number;
}

function bytesOf(array: Column | Float64Array | Uint8Array, count: number): Uint8Array {
  return new Uint8Array(array.buffer, array.byteOffset, count * array.BYTES_PER_ELEMENT);
}

/**
 * The bytes of a generated field: which chunks have been filled, and the cells whose value differs from what the generator gives. The values the generator gives are not stored, since it can reproduce them.
 */
function generatedBytes(store: KindStore, field: string): Uint8Array {
  const state = store.generated.get(field);
  if (state === undefined) {
    throw new RangeError(`${store.spec.name}.${field} is not generated`);
  }
  const column = store.columnOf(field);
  const edits: { readonly cell: number; readonly value: number }[] = [];
  for (const [chunk, flag] of state.realised.entries()) {
    if (flag !== 1) {
      continue;
    }
    const first = chunk * state.spec.chunkSize;
    const last = Math.min(first + state.spec.chunkSize, store.highWater);
    for (let cell = first; cell < last; cell++) {
      const value = column[cell] ?? 0;
      if (!Object.is(value, store.generatedValue(field, cell))) {
        edits.push({ cell, value });
      }
    }
  }
  const out = new Uint8Array(
    WORD_BYTES + state.realised.length + WORD_BYTES + edits.length * (WORD_BYTES + DOUBLE_BYTES),
  );
  const view = new DataView(out.buffer);
  view.setUint32(0, state.realised.length, true);
  out.set(state.realised, WORD_BYTES);
  let offset = WORD_BYTES + state.realised.length;
  view.setUint32(offset, edits.length, true);
  offset += WORD_BYTES;
  for (const { cell, value } of edits) {
    view.setUint32(offset, cell, true);
    view.setFloat64(offset + WORD_BYTES, value, true);
    offset += WORD_BYTES + DOUBLE_BYTES;
  }

  return out;
}

function storeParts(store: KindStore): Uint8Array[] {
  // An anchored kind's ids and liveness follow from the space (one living mote per cell, numbered when the world is built), so only a free kind stores them.
  const parts: Uint8Array[] = store.spec.anchored
    ? []
    : [bytesOf(store.ids, store.highWater), bytesOf(store.alive, store.highWater)];
  if (store.dimensions > 0) {
    parts.push(bytesOf(store.positions, store.highWater * store.dimensions));
  }
  for (const name of store.fieldNames) {
    parts.push(
      store.generated.has(name)
        ? generatedBytes(store, name)
        : bytesOf(store.columnOf(name), store.highWater),
    );
  }

  return parts;
}

/**
 * Writes a world's evolving state as bytes. The format is versioned and fixed: every number is little-endian and arrays are written in field declaration order up to the high-water mark of each kind. A generated field is written as the chunks filled so far and the cells that differ from the generator's values.
 * @param header - The tick, generator state and next id.
 * @param stores - The storage of every kind, in declaration order.
 * @returns The bytes.
 */
export function writeSnapshot(header: SnapshotHeader, stores: readonly KindStore[]): Uint8Array {
  const partsByStore = stores.map(storeParts);
  const total =
    HEADER_WORDS * WORD_BYTES +
    partsByStore.reduce(
      (sum, parts) => sum + WORD_BYTES + parts.reduce((size, part) => size + part.length, 0),
      0,
    );
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(WORD_BYTES, FORMAT_VERSION, true);
  view.setFloat64(TICK_WORD * WORD_BYTES, header.tick, true);
  header.rng.forEach((word, index) => {
    view.setUint32((RNG_WORD + index) * WORD_BYTES, word, true);
  });
  view.setFloat64(NEXT_ID_WORD * WORD_BYTES, header.nextId, true);
  view.setUint32(KIND_COUNT_WORD * WORD_BYTES, stores.length, true);
  let offset = HEADER_WORDS * WORD_BYTES;
  for (const [index, store] of stores.entries()) {
    view.setUint32(offset, store.highWater, true);
    offset += WORD_BYTES;
    for (const part of partsByStore[index] ?? []) {
      out.set(part, offset);
      offset += part.length;
    }
  }

  return out;
}

function copyInto(target: Uint8Array, bytes: Uint8Array, offset: number): number {
  if (offset + target.length > bytes.length) {
    throw new RangeError("the snapshot is truncated");
  }
  target.set(bytes.subarray(offset, offset + target.length));

  return offset + target.length;
}

/** Reads the chunks and edits of a generated field, regenerating the unedited values. Returns the offset after them. */
function readGenerated(
  store: KindStore,
  field: string,
  input: { readonly bytes: Uint8Array; readonly view: DataView },
  start: number,
): number {
  const { bytes, view } = input;
  const state = store.generated.get(field);
  if (state === undefined) {
    throw new RangeError(`${store.spec.name}.${field} is not generated`);
  }
  if (start + WORD_BYTES > bytes.length || view.getUint32(start, true) !== state.realised.length) {
    throw new RangeError(
      `the snapshot has a different chunk count for ${store.spec.name}.${field}`,
    );
  }
  let offset = start + WORD_BYTES;
  const mask = new Uint8Array(state.realised.length);
  offset = copyInto(mask, bytes, offset);
  for (const [chunk, flag] of mask.entries()) {
    if (flag === 1) {
      store.realiseChunk(field, chunk);
    }
  }
  if (offset + WORD_BYTES > bytes.length) {
    throw new RangeError("the snapshot is truncated");
  }
  const editCount = view.getUint32(offset, true);
  offset += WORD_BYTES;
  const column = store.columnOf(field);
  for (let edit = 0; edit < editCount; edit++) {
    if (offset + WORD_BYTES + DOUBLE_BYTES > bytes.length) {
      throw new RangeError("the snapshot is truncated");
    }
    column[view.getUint32(offset, true)] = view.getFloat64(offset + WORD_BYTES, true);
    offset += WORD_BYTES + DOUBLE_BYTES;
  }

  return offset;
}

/**
 * Reads a snapshot into freshly created stores.
 * @param bytes - The bytes written by {@link writeSnapshot}.
 * @param stores - The stores of a world built from the same specification; modified in place.
 * @returns The tick, generator state and next id.
 * @throws RangeError when the bytes are not a snapshot of this version, or do not match the stores.
 */
export function readSnapshot(bytes: Uint8Array, stores: readonly KindStore[]): SnapshotHeader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < HEADER_WORDS * WORD_BYTES || view.getUint32(0, true) !== MAGIC) {
    throw new RangeError("these bytes are not a motes snapshot");
  }
  if (view.getUint32(WORD_BYTES, true) !== FORMAT_VERSION) {
    throw new RangeError("this snapshot has an unsupported format version");
  }
  if (view.getUint32(KIND_COUNT_WORD * WORD_BYTES, true) !== stores.length) {
    throw new RangeError("this snapshot has a different number of kinds");
  }
  const tick = view.getFloat64(TICK_WORD * WORD_BYTES, true);
  const rngWord = (index: number): number => view.getUint32((RNG_WORD + index) * WORD_BYTES, true);
  const [r0, r1, r2, r3] = Array.from({ length: RNG_WORD_COUNT }, (_, index) => rngWord(index));
  if (r0 === undefined || r1 === undefined || r2 === undefined || r3 === undefined) {
    throw new RangeError("the snapshot has no generator state");
  }
  const rng: RngState = [r0, r1, r2, r3];
  const nextId = view.getFloat64(NEXT_ID_WORD * WORD_BYTES, true);
  let offset = HEADER_WORDS * WORD_BYTES;
  for (const store of stores) {
    const highWater = view.getUint32(offset, true);
    offset += WORD_BYTES;
    if (store.spec.anchored && highWater !== store.highWater) {
      throw new RangeError(
        `the snapshot has ${String(highWater)} motes of ${store.spec.name} but the space has ${String(store.highWater)} cells`,
      );
    }
    store.highWater = highWater;
    store.ensureCapacity(Math.max(highWater, 1));
    if (!store.spec.anchored) {
      offset = copyInto(bytesOf(store.ids, highWater), bytes, offset);
      offset = copyInto(bytesOf(store.alive, highWater), bytes, offset);
    }
    if (store.dimensions > 0) {
      offset = copyInto(bytesOf(store.positions, highWater * store.dimensions), bytes, offset);
    }
    for (const name of store.fieldNames) {
      offset = store.generated.has(name)
        ? readGenerated(store, name, { bytes, view }, offset)
        : copyInto(bytesOf(store.columnOf(name), highWater), bytes, offset);
    }
    // The derived indexes are rebuilt from the arrays: living slots by id, dead slots into the free heap.
    store.slotOfId.clear();
    store.free.clear();
    store.liveCount = 0;
    for (let slot = 0; slot < highWater; slot++) {
      if (store.alive[slot] === 1) {
        store.slotOfId.set(store.ids[slot] ?? -1, slot);
        store.liveCount += 1;
      } else {
        store.free.push(slot);
      }
    }
  }
  if (offset !== bytes.length) {
    throw new RangeError("the snapshot has trailing bytes");
  }

  return { nextId, rng, tick };
}
