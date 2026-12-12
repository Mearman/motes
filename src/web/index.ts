export { agentProjection, MARK_COLOUR_LEVELS, pixelsOfCells, projectAgents } from "./agents.ts";
export type { AgentMarks, AgentPlane, AgentProjection } from "./agents.ts";
export { categoricalClassCount, colourise, extent, paletteColour } from "./palettes.ts";
export {
  axisSizes,
  defaultSlice,
  GEODESIC_MAP_WIDTH,
  readSlice,
  sliceField,
  sliceLayout,
  sliceModel,
} from "./slice.ts";
export type { LayerField, Slice, SliceChoice, SliceLayout, Sliceable } from "./slice.ts";
export { base64urlDecode, base64urlEncode } from "./base64url.ts";
export { deflateCodec } from "./deflate-codec.ts";
export { fnv1a64 } from "./digest.ts";
export {
  decodeState,
  ENGINE_MAJOR_VERSION,
  encodeState,
  UrlStateError,
  UrlStateVersionError,
} from "./url-state.ts";
export type { ByteCodec, ModelReference, ViewerState, ViewOptions } from "./url-state.ts";
export { utf8Decode, utf8Encode } from "./utf8.ts";
export { createTimeTravel } from "./time-travel.ts";
export type { TimeTravel, TimeTravelOptions, TravelInstance, TravelWorld } from "./time-travel.ts";
export { parseRequest, parseResponse, transferablesOf } from "./protocol.ts";
export type {
  AgentLayerMarks,
  ErrorResponse,
  FrameResponse,
  InitRequest,
  LayerInfo,
  PauseRequest,
  PlayRequest,
  ReadyResponse,
  SeekRequest,
  StepRequest,
  ViewRequest,
  ViewSelection,
  WorkerRequest,
  WorkerResponse,
} from "./protocol.ts";
export { sampleHistory } from "./series.ts";
export type { MetricSeries } from "./series.ts";
