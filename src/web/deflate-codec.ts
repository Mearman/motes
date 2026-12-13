import type { ByteCodec } from "./url-state.ts";

interface Writer {
  readonly write: (chunk: Uint8Array) => Promise<void>;
  readonly close: () => Promise<void>;
}

interface Reader {
  readonly read: () => Promise<{ readonly done: boolean; readonly value?: Uint8Array }>;
}

interface TransformStream {
  readonly readable: { readonly getReader: () => Reader };
  readonly writable: { readonly getWriter: () => Writer };
}

type StreamConstructor = new (format: string) => TransformStream;

/** The raw deflate format, without the zlib header and checksum, which are wasted bytes in a link. */
const FORMAT = "deflate-raw";

function isConstructor(value: unknown): value is StreamConstructor {
  return typeof value === "function";
}

async function drain(reader: Reader): Promise<Uint8Array[]> {
  const { done, value } = await reader.read();
  if (done) {
    return [];
  }
  const rest = await drain(reader);

  return value === undefined ? rest : [value, ...rest];
}

async function pipe(
  name: "CompressionStream" | "DecompressionStream",
  bytes: Uint8Array,
): Promise<Uint8Array> {
  const found: unknown = Reflect.get(globalThis, name);
  if (!isConstructor(found)) {
    throw new Error(`this environment has no ${name}`);
  }
  const stream = new found(FORMAT);
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  // Writing and reading run together: a stream that is not being read applies back pressure, so writing first and reading after can deadlock.
  const writing = writer.write(bytes).then(async () => writer.close());
  // Awaiting both together keeps a failure of one from leaving the other's rejection unhandled: corrupt input fails the read and the write at once.
  const [chunks] = await Promise.all([drain(reader), writing]);
  const out = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }

  return out;
}

/**
 * Compresses with the platform's `CompressionStream`, which browsers and Node both provide, reached through `globalThis` so the library needs no DOM or Node types.
 */
export const deflateCodec: ByteCodec = {
  compress: async (bytes) => pipe("CompressionStream", bytes),
  decompress: async (bytes) => pipe("DecompressionStream", bytes),
};
