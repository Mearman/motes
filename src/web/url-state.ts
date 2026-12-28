import { base64urlDecode, base64urlEncode } from "./base64url.ts";
import { utf8Decode, utf8Encode } from "./utf8.ts";
import { canonicalJson } from "../document/canonical.ts";
import {
  decodeDocumentPayload,
  decodeTemplateEdit,
  encodeDocumentPayload,
  encodeTemplateEdit,
  LinkPayloadError,
  templateVersion,
} from "../document/link.ts";
import type { CheckResult } from "../document/check.ts";
import type { MotesDocument } from "../document/schema.ts";
import type { ParameterValue } from "@mearman/motes-wasm";
import type { OrbitCamera } from "./camera.ts";
import { CUTAWAY_MODES } from "./volume.ts";
import type { ClipPlane, CutawayMode, ViewMode, WorldView } from "./volume.ts";

/**
 * The major version of the engine and of the link format. A link made by another major version is rejected, because the same state would not rebuild the same system.
 */
export const ENGINE_MAJOR_VERSION = 3;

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
  /** The three-dimensional view (mode, drawn axes, clip plane and camera), whose mode may name the slice, or `undefined` (or absent) for a view that names none. */
  readonly world?: WorldView | undefined;
  /** The views of the model's editor that are shown, as letters in a fixed order (`b` the blocks, `t` the TypeScript, `p` the Python), or `undefined` (or absent) for the default of the window the link opens in. */
  readonly panes?: string | undefined;
  /** Optional focused topopolis segment index (`s` in `v` when present). */
  readonly segment?: number | undefined;
  /** Optional topopolis cutaway mode (`u` in `v` when present). */
  readonly cutaway?: CutawayMode | undefined;
}

/** The letters of the editor's views a link may name, at least one, in their fixed order. */
const PANES_PATTERN = /^(?=.)b?t?p?$/u;

/** The version of the link's three-dimensional view (the view's `g` key). A link whose `g` has another version opens as the slice, as a link without one does. */
export const WORLD_VIEW_VERSION = 2;
/** The link keeps the camera's angles in milliradians and its distance and target in thousandths of a unit, as integers, so a view round-trips exactly. */
export const CAMERA_STEPS_PER_UNIT = 1000;

/**
 * Which model a link opens: one of the library by identifier, a library model's template document as the user edited it, a document of the user's own, or the text of a model written by the user.
 */
export type ModelReference =
  | { readonly kind: "id"; readonly id: string }
  | {
      readonly kind: "document";
      /** The library model whose template was edited, which names the model the link opens; undefined for a document of the user's own, which is a model by itself whatever its name. */
      readonly id?: string | undefined;
      /** The document, which the reader validates and prints as the program it runs. */
      readonly document: MotesDocument;
    }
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
 * Finds the template document of a library model by the model's id, for a link that carries an edit relative to it; injected so this module holds no templates.
 * @param id - The model's id.
 * @returns The template, or undefined when no model of that id has one.
 */
export type TemplateSource = (id: string) => Promise<MotesDocument | undefined>;

/**
 * A link that cannot be read.
 */
export class UrlStateError extends RangeError {}

/**
 * A link that carries an edit relative to a template other than the one this app has: another release changed the template since the link was made.
 */
export class UrlStateTemplateError extends UrlStateError {
  /** The model whose template changed. */
  public readonly id: string;

  /**
   * Creates the error.
   * @param id - The model whose template changed.
   */
  public constructor(id: string) {
    super(
      `This link holds changes to the ${id} model as another release has it. This release's ${id} model is not the same, so the changes do not fit it.`,
    );
    this.id = id;
  }
}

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
      `This link was made by version ${String(found)} of the engine. This is version ${String(ENGINE_MAJOR_VERSION)}, which would not run the same world.`,
    );
    this.found = found;
  }
}

const SEPARATOR = ".";
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const DECIMAL_PATTERN = /^(?:0|[1-9]\d*)$/u;
const SEGMENTS_WITH_ID = 2;
const SEGMENTS_WITH_SOURCE = 3;
/** The value of the payload's `d` key when the third segment is a whole motes document rather than a model's source text. */
const DOCUMENT_SEGMENT = 1;
/** The value of the payload's `d` key when the third segment is an edit relative to the template of the model `m` names, at the version `b` names. */
const TEMPLATE_EDIT_SEGMENT = 2;
/** A template's version as the payload's `b` holds it: 16 lower-case hex digits. */
const VERSION_PATTERN = /^[0-9a-f]{16}$/u;
/** More than any lattice the library can hold, so a hostile link cannot ask for an enormous array. */
const MAX_DIMENSIONS = 64;

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What is wrong with a link whose text does not decode. The decoder's own words name its parts, which mean nothing to whoever follows the link, so they are kept as the error's cause. */
const DAMAGED = "it is cut short or damaged";

function fail(reason: string, cause?: unknown): never {
  throw new UrlStateError(`The link is not valid: ${reason}.`, { cause });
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

function signedInteger(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    return fail(`${name} must be an integer`);
  }

  return value;
}

function integerList(value: unknown, name: string): number[] {
  if (!Array.isArray(value) || value.length > MAX_DIMENSIONS) {
    return fail(`${name} must be a short list`);
  }

  return value.map((entry: unknown) => integer(entry, name));
}

const LINK_MODES: readonly ViewMode[] = [
  "globe",
  "orbital",
  "slice",
  "topopolis",
  "volume3d",
  "volume4d",
];
const CAMERA_FIELDS = 6;
const VOLUME_AXES = 3;

/**
 * A camera on the link's integer grid: angles to the milliradian, distance and target to the thousandth.
 * @param camera - A camera.
 * @returns The camera as a link reproduces it.
 */
export function quantiseCamera(camera: OrbitCamera): OrbitCamera {
  const step = (value: number): number =>
    Math.round(value * CAMERA_STEPS_PER_UNIT) / CAMERA_STEPS_PER_UNIT;
  const [x, y, z] = camera.target;

  return {
    distance: step(camera.distance),
    pitch: step(camera.pitch),
    target: [step(x), step(y), step(z)],
    yaw: step(camera.yaw),
  };
}

function cameraIntegers(camera: OrbitCamera): number[] {
  const [x, y, z] = camera.target;

  return [camera.yaw, camera.pitch, camera.distance, x, y, z].map((value) => {
    const scaled = Math.round(value * CAMERA_STEPS_PER_UNIT);

    // -0 and 0 are the same position, and JSON has one spelling for them.
    return scaled === 0 ? 0 : scaled;
  });
}

function parseWorld(value: unknown): WorldView | undefined {
  if (!isRecord(value)) {
    return fail("the three-dimensional view must be an object");
  }
  if (value.n !== WORLD_VIEW_VERSION) {
    // A later revision of the view: what it means is unknown here, so the link opens as the slice it also holds.
    return undefined;
  }
  const mode = LINK_MODES.find((name) => name === value.m);
  if (mode === undefined) {
    return fail("the view mode is not known");
  }
  const [a, b, c, ...extra] = integerList(requireKey(value, "d"), "the drawn axes");
  if (a === undefined || b === undefined || c === undefined || extra.length > 0) {
    return fail("the drawn axes must be three");
  }
  const cameraList = requireKey(value, "c");
  if (!Array.isArray(cameraList) || cameraList.length !== CAMERA_FIELDS) {
    return fail(`the camera must be ${String(CAMERA_FIELDS)} integers`);
  }
  const [yaw = 0, pitch = 0, distance = 0, x = 0, y = 0, z = 0] = cameraList.map(
    (entry: unknown) => signedInteger(entry, "a camera value") / CAMERA_STEPS_PER_UNIT,
  );
  let clip: ClipPlane | undefined;
  if ("k" in value) {
    const [axis, position, ...rest] = integerList(value.k, "the clip plane");
    if (axis === undefined || position === undefined || rest.length > 0 || axis >= VOLUME_AXES) {
      return fail("the clip plane must be a drawn axis and a position");
    }
    clip = { axis, position };
  }

  return { axes: [a, b, c], camera: { distance, pitch, target: [x, y, z], yaw }, clip, mode };
}

function parseCutaway(value: unknown): CutawayMode {
  const cutaway = CUTAWAY_MODES.find((entry) => entry === value);
  if (cutaway === undefined) {
    return fail("the cutaway mode is not known");
  }

  return cutaway;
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
  const segment = "s" in value ? integer(value.s, "the segment") : undefined;
  const cutaway = "u" in value ? parseCutaway(value.u) : undefined;

  return {
    axes: [across, down],
    cells: cells === 1,
    ...(cutaway === undefined ? {} : { cutaway }),
    fixed: integerList(requireKey(value, "f"), "the fixed coordinates"),
    hiddenAgents: [...new Set(hidden)].toSorted((a, b) => a - b),
    layer: integer(requireKey(value, "l"), "the layer"),
    ...("o" in value ? { panes: parsePanes(value.o) } : {}),
    ...(segment === undefined ? {} : { segment }),
    world: "g" in value ? parseWorld(value.g) : undefined,
  };
}

function parsePanes(value: unknown): string {
  if (typeof value !== "string" || !PANES_PATTERN.test(value)) {
    return fail("the panes must be one or more of b, t and p, in that order");
  }

  return value;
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
  const clip = state.view.world?.clip;
  const clipCounts: readonly [string, number][] =
    clip === undefined
      ? []
      : [
          ["the clip axis", clip.axis],
          ["the clip position", clip.position],
        ];
  const segmentCounts: readonly [string, number][] =
    state.view.segment === undefined ? [] : [["the segment", state.view.segment]];
  for (const [name, value] of [
    ["the engine version", state.engine],
    ["the seed", state.seed],
    ["the tick", state.tick],
    ["the layer", state.view.layer],
    ...state.view.axes.map((axis): [string, number] => ["an axis", axis]),
    ...state.view.fixed.map((fixed): [string, number] => ["a fixed coordinate", fixed]),
    ...state.view.hiddenAgents.map((index): [string, number] => ["a hidden agent layer", index]),
    ...(state.view.world?.axes ?? []).map((axis): [string, number] => ["a drawn axis", axis]),
    ...clipCounts,
    ...segmentCounts,
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new UrlStateError(`${name} must be a non-negative integer.`);
    }
  }
  if (state.view.cutaway !== undefined && !CUTAWAY_MODES.includes(state.view.cutaway)) {
    throw new UrlStateError("the cutaway mode must be exterior, cutaway, or interior.");
  }
  const camera = state.view.world?.camera;
  if (
    camera !== undefined &&
    ![camera.yaw, camera.pitch, camera.distance, ...camera.target].every(Number.isFinite)
  ) {
    throw new UrlStateError("the camera must be finite.");
  }
}

/**
 * The third segment of a link and the payload keys that say what it is, for a model that is not the library's as it stands.
 * @param model - The model.
 * @param codec - Compresses a custom model's source or a whole document.
 * @param templates - Finds the template an edited document was made from.
 * @returns The keys and the segment, or undefined for a library model, or a document equal to its template, whose link names the model alone.
 */
async function thirdSegment(
  model: ModelReference,
  codec: Readonly<ByteCodec>,
  templates: TemplateSource,
): Promise<{ readonly keys: Record<string, Json>; readonly segment: string } | undefined> {
  if (model.kind === "source") {
    return {
      keys: {},
      segment: base64urlEncode(await codec.compress(utf8Encode(model.source))),
    };
  }
  if (model.kind === "id") {
    return undefined;
  }
  const template = model.id === undefined ? undefined : await templates(model.id);
  if (template === undefined) {
    return {
      keys: { d: DOCUMENT_SEGMENT },
      segment: await encodeDocumentPayload(model.document, codec),
    };
  }
  if (canonicalJson(template) === canonicalJson(model.document)) {
    return undefined;
  }

  return {
    keys: { b: templateVersion(template), d: TEMPLATE_EDIT_SEGMENT },
    segment: encodeTemplateEdit(template, model.document),
  };
}

/**
 * Encodes a state as the text of a URL fragment.
 *
 * The text is `<engine>.<payload>` for a library model, `<engine>.<payload>.<edit>` for a library model whose template document was edited, `<engine>.<payload>.<document>` for a document of the user's own or an edited document of a model this app has no template for, and `<engine>.<payload>.<source>` for a model written by the user. The payload is base64url of the UTF-8 of a JSON object whose keys are in a fixed order (`b` the version of the template the edit is relative to, as `templateVersion` gives it, only when the third segment is an edit, `d` 2 when the third segment is an edit and 1 when it is a whole document, `m` the library model's id, absent for a model of the user's own, a document or code, `p` the parameters sorted by name, `s` the seed, `t` the tick, `v` the view: `a` the axes, `f` the fixed coordinates, `l` the layer, only when something is not drawn `c` 0 for hidden cells and `h` the hidden agent layers, ascending, only when the system is drawn in three dimensions `g` the three-dimensional view: `c` the camera's yaw, pitch, distance and target x, y and z as integers per {@link CAMERA_STEPS_PER_UNIT}, `d` the three drawn axes, `k` the clip plane's drawn axis and last kept position when there is one, `m` the mode and `n` {@link WORLD_VIEW_VERSION}, only when they are not the window's default `o` the editor's views shown as letters in the fixed order `b`, `t`, `p`, and optionally `s` the viewed topopolis segment and `u` its cutaway mode), so equal states give equal strings. The edit is the segment `encodeTemplateEdit` writes: the runs of the template's canonical JSON the document keeps and the text it adds, uncompressed, so the same edit is spelled the same in every engine; a document equal to its template is linked as the library model alone. The document is the segment `encodeDocumentPayload` writes: the document's canonical JSON, compressed, as base64url. The source is base64url of the compressed UTF-8 of the model text. Compressed bytes depend on the compressor, so two engines may spell the same document or source differently; both spellings decode to the same state.
 * @param state - The state.
 * @param codec - Compresses a custom model's source or a whole document. Not called for a library model or an edit of its template.
 * @param templates - Finds the template of an edited document's model. Not called for any other model.
 * @returns The fragment text, without a leading `#`.
 * @throws UrlStateError when a number is not finite or not a non-negative integer where one is required, or the id is not lower case words joined by hyphens.
 * @throws LinkPayloadError when an edited document needs more characters than a link holds.
 */
export async function encodeState(
  state: ViewerState,
  codec: Readonly<ByteCodec>,
  templates: TemplateSource,
): Promise<string> {
  checkCounts(state);
  const id = state.model.kind === "source" ? undefined : state.model.id;
  if (id !== undefined && !ID_PATTERN.test(id)) {
    throw new UrlStateError(`The model id ${id} is not valid.`);
  }
  const parameters: Record<string, Json> = {};
  for (const name of Object.keys(state.values).toSorted()) {
    const value = state.values[name];
    if (value !== undefined) {
      parameters[name] = canonicalValue(value, name);
    }
  }
  const third = await thirdSegment(state.model, codec, templates);
  const payload: Record<string, Json> = { ...third?.keys };
  if (id !== undefined) {
    payload.m = id;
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
  // Written only where the view names how the system is drawn, the slice of a system that opens in three dimensions included; a link that names nothing leaves it to the system.
  const world = state.view.world;
  if (world !== undefined) {
    const written: Record<string, Json> = {
      c: cameraIntegers(world.camera),
      d: [...world.axes],
    };
    if (world.clip !== undefined) {
      written.k = [world.clip.axis, world.clip.position];
    }
    written.m = world.mode;
    written.n = WORLD_VIEW_VERSION;
    view.g = written;
  }
  // The editor's views are written only when they are not the window's default, so a link of the default view is the one an earlier revision wrote.
  if (state.view.panes !== undefined) {
    if (!PANES_PATTERN.test(state.view.panes)) {
      throw new UrlStateError(
        `The panes ${state.view.panes} are not one or more of b, t and p, in that order.`,
      );
    }
    view.o = state.view.panes;
  }
  if (state.view.segment !== undefined) {
    view.s = state.view.segment;
  }
  if (state.view.cutaway !== undefined) {
    view.u = state.view.cutaway;
  }
  payload.v = view;
  const segments = [String(state.engine), base64urlEncode(utf8Encode(JSON.stringify(payload)))];
  if (third !== undefined) {
    segments.push(third.segment);
  }

  return segments.join(SEPARATOR);
}

/**
 * The library model a payload names by its `m`.
 * @param payload - The link's payload.
 * @returns The id.
 */
function libraryId(payload: Readonly<Record<string, unknown>>): string {
  const id = payload.m;
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    return fail("the model id is missing or invalid");
  }

  return id;
}

/**
 * Reads an edit relative to the template a payload names.
 * @param payload - The link's payload.
 * @param id - The model the payload names.
 * @param third - The link's third segment.
 * @param templates - Finds the model's template.
 * @returns The checked document.
 * @throws UrlStateTemplateError when this app's template is not the version the link was made from.
 * @throws LinkPayloadError when the segment is not an edit `encodeTemplateEdit` writes.
 */
async function editOf(
  payload: Readonly<Record<string, unknown>>,
  id: string,
  third: string,
  templates: TemplateSource,
): Promise<CheckResult> {
  const version = payload.b;
  if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
    return fail("the template version is missing or invalid");
  }
  const template = await templates(id);
  if (template === undefined) {
    return fail(`it edits the template of ${id}, and this app has no template of that name`);
  }
  if (templateVersion(template) !== version) {
    throw new UrlStateTemplateError(id);
  }

  return decodeTemplateEdit(third, template);
}

/**
 * The model a link opens: a library model alone, with its template document as edited, a document of the user's own, or a model's source.
 * @param payload - The link's payload.
 * @param third - The link's third segment, or undefined for a library model alone.
 * @param codec - Decompresses the third segment.
 * @param templates - Finds the template an edit is relative to.
 * @returns The reference.
 */
async function modelOf(
  payload: Readonly<Record<string, unknown>>,
  third: string | undefined,
  codec: Readonly<ByteCodec>,
  templates: TemplateSource,
): Promise<ModelReference> {
  if (third === undefined) {
    return { id: libraryId(payload), kind: "id" };
  }
  if (payload.d === DOCUMENT_SEGMENT || payload.d === TEMPLATE_EDIT_SEGMENT) {
    // A whole document that names no library model is a model by itself; an edit is always of a library model's template.
    const id = payload.d === DOCUMENT_SEGMENT && !("m" in payload) ? undefined : libraryId(payload);
    let checked: CheckResult;
    try {
      checked =
        id === undefined || payload.d === DOCUMENT_SEGMENT
          ? await decodeDocumentPayload(third, codec)
          : await editOf(payload, id, third, templates);
    } catch (error) {
      if (error instanceof LinkPayloadError) {
        throw new UrlStateError(`The link's document cannot be read: ${error.message}`, {
          cause: error,
        });
      }
      throw error;
    }
    if (!checked.ok) {
      return fail(
        `the document is not valid: ${checked.diagnostics.map((finding) => finding.message).join("; ")}`,
      );
    }

    return id === undefined
      ? { document: checked.document, kind: "document" }
      : { document: checked.document, id, kind: "document" };
  }
  try {
    return { kind: "source", source: utf8Decode(await codec.decompress(base64urlDecode(third))) };
  } catch (error) {
    return fail(DAMAGED, error);
  }
}

/**
 * Decodes the text `encodeState` produces. Keys it does not know are ignored, which is how a later minor revision of the same major version may add to a link.
 * @param text - The fragment text, with or without a leading `#`.
 * @param codec - Decompresses a custom model's source or a whole document.
 * @param templates - Finds the template an edit is relative to. Not called for any other link.
 * @returns The state.
 * @throws UrlStateVersionError when the link names another engine major version.
 * @throws UrlStateTemplateError when the link edits a template this app has at another version.
 * @throws UrlStateError when the text is not a link of this format.
 */
export async function decodeState(
  text: string,
  codec: Readonly<ByteCodec>,
  templates: TemplateSource,
): Promise<ViewerState> {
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
  try {
    parsed = JSON.parse(utf8Decode(base64urlDecode(payloadText)));
  } catch (error) {
    return fail(DAMAGED, error);
  }
  if (!isRecord(parsed)) {
    return fail("the payload must be an object");
  }
  const model = await modelOf(parsed, sourceText, codec, templates);

  return {
    engine,
    model,
    seed: integer(requireKey(parsed, "s"), "the seed"),
    tick: integer(requireKey(parsed, "t"), "the tick"),
    values: parseValues(requireKey(parsed, "p")),
    view: parseView(requireKey(parsed, "v")),
  };
}
