import type { AgentLayerMarks, AgentMarks, FrameResponse, StrokeMarks } from "@mearman/motes/web";
import type { AgentLayerSpec } from "@mearman/motes-wasm";

/**
 * How an agent layer encodes its motes, in words: what colours, sizes and points each mark.
 * @param spec - The layer.
 * @returns A phrase, empty for a layer drawn in one colour at one size without a heading.
 */
export function agentEncoding(spec: AgentLayerSpec): string {
  const parts: string[] = [];
  if (spec.colour.by === "field") {
    parts.push(`coloured by ${spec.colour.field}`);
  }
  if (spec.size !== undefined) {
    parts.push(`sized by ${spec.size.field}`);
  }
  if (spec.heading !== undefined) {
    parts.push("pointing where each heads");
  }

  return parts.join(", ");
}

/** What a frame shows of an agent layer: its marks, that it was switched off, or that its motes live on another tier than the cell layer shown. */
export type AgentLayerState = AgentMarks | "hidden" | "another tier";

/**
 * What a frame shows of an agent layer.
 * @param frame - The latest frame, `undefined` before the first.
 * @param index - The layer's place among the model's agent layers.
 * @returns Its state, `undefined` before the first frame.
 */
export function agentLayerState(
  frame: Pick<FrameResponse, "agents" | "view"> | undefined,
  index: number,
): AgentLayerState | undefined {
  if (frame === undefined) {
    return undefined;
  }
  if (frame.view.hiddenAgents.includes(index)) {
    return "hidden";
  }

  // The runner draws every layer that is switched on but those of the other tiers.
  return frame.agents.find((entry) => entry.index === index)?.marks ?? "another tier";
}

/**
 * The state of one agent layer in words, for its legend entry and its row in the inspector.
 * @param spec - The layer.
 * @param state - What the latest frame shows of it, `undefined` before the first frame.
 * @param shownLayer - The label of the cell layer shown, whose tier the frame is of.
 * @returns `hidden`, that it is on another tier than the layer shown, or how many of its motes the slice shows and how they are drawn; empty before the first frame.
 */
export function agentSummary(
  spec: AgentLayerSpec,
  state: AgentLayerState | undefined,
  shownLayer: string,
): string {
  if (state === undefined) {
    return "";
  }
  if (state === "hidden") {
    return state;
  }
  if (state === "another tier") {
    return `on another tier than ${shownLayer}`;
  }
  const encoding = agentEncoding(spec);
  const shown = `${state.x.length.toLocaleString("en-GB")} of ${state.total.toLocaleString("en-GB")} shown`;

  return encoding === "" ? shown : `${shown}, ${encoding}`;
}

/**
 * The text alternative of the agent overlay: for each drawn layer its name and how many of its motes the slice shows, then how many of the world's strokes it shows.
 * @param layers - The model's agent layers.
 * @param drawn - The marks of the drawn layers.
 * @param strokes - The world's drawing on the slice.
 * @returns A sentence per drawn layer, or a sentence saying none is drawn, and a sentence on the drawing when the world has one.
 * @throws RangeError when a drawn layer is not one of the model's, a broken invariant of the frame.
 */
export function overlayLabel(
  layers: readonly AgentLayerSpec[],
  drawn: readonly AgentLayerMarks[],
  strokes: StrokeMarks,
): string {
  const sentences = drawn.map(({ index, marks }) => {
    const spec = layers[index];
    if (spec === undefined) {
      throw new RangeError(`no agent layer ${String(index)}`);
    }

    return `${spec.label}: ${marks.x.length.toLocaleString("en-GB")} of ${marks.total.toLocaleString("en-GB")} shown.`;
  });
  const agents = sentences.length === 0 ? "No agents drawn." : sentences.join(" ");

  return strokes.total === 0
    ? agents
    : `${agents} Drawing: ${strokes.x0.length.toLocaleString("en-GB")} lines shown from ${strokes.total.toLocaleString("en-GB")} strokes.`;
}
