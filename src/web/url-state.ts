import { base64urlDecode, base64urlEncode } from "./base64url.ts";
import { utf8Decode, utf8Encode } from "./utf8.ts";
import type { ParameterValue } from "@mearman/motes-wasm";

/**
 * The major version of the engine and of the link format. A link made by another major version is rejected, because the same state would not rebuild the same system.
 */
export const ENGINE_MAJOR_VERSION = 1;

/**
 * How the interface shows the system. All of it is applied after the system is rebuilt, so none changes what the system does.
 */
export interface ViewOptions {
  /** The index of the layer shown, in the order of the model's layers. */
  readonly layer: number;
  /** The two lattice axes drawn horizontally and vertically. */
  readonly axes: readonly [number, number];
  /** One coordinate per lattice axis: where the slice cuts the axes that are not drawn. */
  readonly fixed: readonly number[];
  /** Whether the cell layer (the patches) is drawn. */
  readonly cells: boolean;
  /** The indices of the agent layers not drawn, ascending, in the order of the model's agent layers; every other agent layer is drawn over the cells. */
  readonly hiddenAgents: readonly number[];
}

/**
 * Which model a link opens: one of the library by identifier, or the text of a model written by the user.
 */
export type ModelReference =
  | { readonly kind: "id"; readonly id: string }
  | { readonly kind: "source"; readonly source: string };

/**
 * Everything a link holds: enough to rebuild a running system at the same tick.
 */
export interface ViewerState {
  /** The engine major version the state was made by. */
  readonly engine: number;
  /** The model. */
  readonly model: ModelReference;
  /** A value for every parameter the interface chose. */
  readonly values: Readonly<Record<string, ParameterValue>>;
  /** The seed of the world. A non-negative integer. */
  readonly seed: number;
  /** The tick the system is at. A non-negative integer. */
  readonly tick: number;
  /** How the system is shown. */
  readonly view: ViewOptions;
}

/**
 * Compression for the source text of a custom model, injected so this module depends on no global.
 */
export interface ByteCodec {
  /**
   * Compresses bytes.
   * @param bytes - The bytes.
   * @returns The compressed bytes.
   */
  compress: (bytes: Uint8Array) => Promise<Uint8Array>;
  /**
   * Reverses `compress`.
   * @param bytes - The compressed bytes.
   * @returns The original bytes.
   */
  decompress: (bytes: Uint8Array) => Promise<Uint8Array>;
}

/**
 * A link that cannot be read.
 */
export class UrlStateError extends RangeError {}

/**
 * A link made by an engine of another major version.
 */
export class UrlStateVersionError extends UrlStateError {
  /** The version the link names. */
  public readonly found: number;

  /**
   * Creates the error.
   * @param found - The version the link names.
   */
  public constructor(found: number) {
    super(
      `This link was made by version ${String(found)} of the engine, but this app runs version ${String(ENGINE_MAJOR_VERSION)}, so it cannot rebuild the same system.`,
    );
    this.found = found;
  }
}

const SEPARATOR = ".";
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const DECIMAL_PATTERN = /^(?:0|[1-9]\d*)$/u;
const SEGMENTS_WITH_ID = 2;
const SEGMENTS_WITH_SOURCE = 3;
/** More than any lattice the library can hold, so a hostile link cannot ask for an enormous array. */
const MAX_DIMENSIONS = 64;

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(reason: string): never {
  throw new UrlStateError(`The link is not valid: ${reason}.`);
}

function integer(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return fail(`${name} must be a non-negative integer`);
  }

  return value;
}

function requireKey(record: Readonly<Record<string, unknown>>, key: string): unknown {
  if (!(key in record)) {
    return fail(`it has no ${key}`);
  }

  return record[key];
}

function integerList(value: unknown, name: string): number[] {
  if (!Array.isArray(value) || value.length > MAX_DIMENSIONS) {
    return fail(`${name} must be a short list`);
  }

  return value.map((entry: unknown) => integer(entry, name));
}

function parseView(value: unknown): ViewOptions {
  if (!isRecord(value)) {
    return fail("the view must be an object");
  }
  const [across, down, ...rest] = integerList(requireKey(value, "a"), "the axes");
  if (rest.length > 0 || across === undefined || down === undefined) {
    return fail("the axes must be a pair");
  }

  const cells = "c" in value ? integer(value.c, "the cells switch") : 1;
  if (cells > 1) {
    return fail("the cells switch must be 0 or 1");
  }
  const hidden = "h" in value ? integerList(value.h, "the hidden agent layers") : [];

  return {
    axes: [across, down],
    cells: cells === 1,
    fixed: integerList(requireKey(value, "f"), "the fixed coordinates"),
    hiddenAgents: [...new Set(hidden)].toSorted((a, b) => a - b),
    layer: integer(requireKey(value, "l"), "the layer"),
  };
}

function parseValues(value: unknown): Record<string, ParameterValue> {
  if (!isRecord(value)) {
    return fail("the parameters must be an object");
  }
  const values: Record<string, ParameterValue> = {};
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry === "string" || (typeof entry === "number" && Number.isFinite(entry))) {
      values[name] = entry;
    } else {
      return fail(`the parameter ${name} must be a number or a string`);
    }
  }

  return values;
}

function canonicalValue(value: ParameterValue, name: string): ParameterValue {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new UrlStateError(`The parameter ${name} must be finite.`);
    }

    // -0 and 0 are the same parameter, and JSON has one spelling for them.
    return value === 0 ? 0 : value;
  }

  return value;
}

function checkCounts(state: ViewerState): void {
  for (const [name, value] of [
    ["the engine version", state.engine],
    ["the seed", state.seed],
    ["the tick", state.tick],
    ["the layer", state.view.layer],
    ...state.view.axes.map((axis): [string, number] => ["an axis", axis]),
    ...state.view.fixed.map((fixed): [string, number] => ["a fixed coordinate", fixed]),
    ...state.view.hiddenAgents.map((index): [string, number] => ["a hidden agent layer", index]),
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new UrlStateError(`${name} must be a non-negative integer.`);
    }
  }
}

/**
 * Encodes a state as the text of a URL fragment.
 *
 * The text is `<engine>.<payload>` for a library model, and `<engine>.<payload>.<source>` for a model written by the user. The payload is base64url of the UTF-8 of a JSON object whose keys are in a fixed order (`m` the model id, `p` the parameters sorted by name, `s` the seed, `t` the tick, `v` the view: `a` the axes, `f` the fixed coordinates, `l` the layer, and only when something is not drawn `c` 0 for hidden cells and `h` the hidden agent layers, ascending), so equal states give equal strings. The source is base64url of the compressed UTF-8 of the model text. Compressed bytes depend on the compressor, so two engines may spell the same custom source differently; both spellings decode to the same state.
 * @param state - The state.
 * @param codec - Compresses a custom model's source. Not called for a library model.
 * @returns The fragment text, without a leading `#`.
 * @throws UrlStateError when a number is not finite or not a non-negative integer where one is required, or the id is not lower case words joined by hyphens.
 */
export async function encodeState(state: ViewerState, codec: Readonly<ByteCodec>): Promise<string> {
  checkCounts(state);
  if (state.model.kind === "id" && !ID_PATTERN.test(state.model.id)) {
    throw new UrlStateError(`The model id ${state.model.id} is not valid.`);
  }
  const parameters: Record<string, Json> = {};
  for (const name of Object.keys(state.values).toSorted()) {
    const value = state.values[name];
    if (value !== undefined) {
      parameters[name] = canonicalValue(value, name);
    }
  }
  const payload: Record<string, Json> = {};
  if (state.model.kind === "id") {
    payload.m = state.model.id;
  }
  payload.p = parameters;
  payload.s = state.seed;
  payload.t = state.tick;
  const view: Record<string, Json> = {
    a: [...state.view.axes],
    f: [...state.view.fixed],
    l: state.view.layer,
  };
  // What is drawn is written only when it differs from the default, everything drawn, so a link of that view is the one an earlier revision wrote.
  if (!state.view.cells) {
    view.c = 0;
  }
  if (state.view.hiddenAgents.length > 0) {
    view.h = [...new Set(state.view.hiddenAgents)].toSorted((a, b) => a - b);
  }
  payload.v = view;
  const segments = [String(state.engine), base64urlEncode(utf8Encode(JSON.stringify(payload)))];
  if (state.model.kind === "source") {
    segments.push(base64urlEncode(await codec.compress(utf8Encode(state.model.source))));
  }

  return segments.join(SEPARATOR);
}

/**
 * Decodes the text `encodeState` produces. Keys it does not know are ignored, which is how a later minor revision of the same major version may add to a link.
 * @param text - The fragment text, with or without a leading `#`.
 * @param codec - Decompresses a custom model's source.
 * @returns The state.
 * @throws UrlStateVersionError when the link names another engine major version.
 * @throws UrlStateError when the text is not a link of this format.
 */
export async function decodeState(text: string, codec: Readonly<ByteCodec>): Promise<ViewerState> {
  const segments = (text.startsWith("#") ? text.slice(1) : text).split(SEPARATOR);
  const [versionText, payloadText, sourceText] = segments;
  if (versionText === undefined || !DECIMAL_PATTERN.test(versionText)) {
    return fail("it does not start with an engine version");
  }
  const engine = Number(versionText);
  if (engine !== ENGINE_MAJOR_VERSION) {
    throw new UrlStateVersionError(engine);
  }
  if (
    payloadText === undefined ||
    (segments.length !== SEGMENTS_WITH_ID && segments.length !== SEGMENTS_WITH_SOURCE)
  ) {
    return fail("it has the wrong number of parts");
  }
  let parsed: unknown;
  let source: string | undefined;
  try {
    parsed = JSON.parse(utf8Decode(base64urlDecode(payloadText)));
    if (sourceText !== undefined) {
      source = utf8Decode(await codec.decompress(base64urlDecode(sourceText)));
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : "it cannot be read");
  }
  if (!isRecord(parsed)) {
    return fail("the payload must be an object");
  }
  const id = parsed.m;
  let model: ModelReference;
  if (source !== undefined) {
    model = { kind: "source", source };
  } else if (typeof id === "string" && ID_PATTERN.test(id)) {
    model = { id, kind: "id" };
  } else {
    return fail("the model id is missing or invalid");
  }

  return {
    engine,
    model,
    seed: integer(requireKey(parsed, "s"), "the seed"),
    tick: integer(requireKey(parsed, "t"), "the tick"),
    values: parseValues(requireKey(parsed, "p")),
    view: parseView(requireKey(parsed, "v")),
  };
}
