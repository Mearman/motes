import type { Column } from "./kind.ts";
import type { RngState } from "./rng.ts";
import type { KindStore } from "./store.ts";

const MAGIC = 0x4d4f5445;
const FORMAT_VERSION = 1;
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

function storeSize(store: KindStore): number {
  let size = WORD_BYTES;
  const count = store.highWater;
  size += count * (DOUBLE_BYTES + 1 + store.dimensions * DOUBLE_BYTES);
  for (const name of store.fieldNames) {
    size += count * (store.columns.get(name)?.BYTES_PER_ELEMENT ?? 0);
  }

  return size;
}

/**
 * Writes a world's evolving state as bytes. The format is versioned and fixed: every number is little-endian and arrays are written in field declaration order up to the high-water mark of each kind.
 * @param header - The tick, generator state and next id.
 * @param stores - The storage of every kind, in declaration order.
 * @returns The bytes.
 */
export function writeSnapshot(header: SnapshotHeader, stores: readonly KindStore[]): Uint8Array {
  const total =
    HEADER_WORDS * WORD_BYTES + stores.reduce((sum, store) => sum + storeSize(store), 0);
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
  for (const store of stores) {
    view.setUint32(offset, store.highWater, true);
    offset += WORD_BYTES;
    const parts: Uint8Array[] = [
      bytesOf(store.ids, store.highWater),
      bytesOf(store.alive, store.highWater),
    ];
    if (store.dimensions > 0) {
      parts.push(bytesOf(store.positions, store.highWater * store.dimensions));
    }
    for (const name of store.fieldNames) {
      const column = store.columns.get(name);
      if (column === undefined) {
        throw new Error(`field ${name} vanished`);
      }
      parts.push(bytesOf(column, store.highWater));
    }
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
  }

  return out;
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
    const targets: Uint8Array[] = [bytesOf(store.ids, highWater), bytesOf(store.alive, highWater)];
    if (store.dimensions > 0) {
      targets.push(bytesOf(store.positions, highWater * store.dimensions));
    }
    for (const name of store.fieldNames) {
      const column = store.columns.get(name);
      if (column === undefined) {
        throw new Error(`field ${name} vanished`);
      }
      targets.push(bytesOf(column, highWater));
    }
    for (const target of targets) {
      if (offset + target.length > bytes.length) {
        throw new RangeError("the snapshot is truncated");
      }
      target.set(bytes.subarray(offset, offset + target.length));
      offset += target.length;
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
