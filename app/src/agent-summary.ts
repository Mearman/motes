import type { AgentLayerMarks, AgentMarks, StrokeMarks } from "@mearman/motes/web";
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

/**
 * The state of one agent layer for its legend entry.
 * @param spec - The layer.
 * @param marks - Its marks in the latest frame, `undefined` before the first frame that draws it.
 * @param hidden - Whether the layer is switched off.
 * @returns `hidden`, or how many of its motes the slice shows and how they are drawn.
 */
export function agentSummary(
  spec: AgentLayerSpec,
  marks: AgentMarks | undefined,
  hidden: boolean,
): string {
  if (hidden) {
    return "hidden";
  }
  if (marks === undefined) {
    return "";
  }
  const encoding = agentEncoding(spec);
  const shown = `${marks.x.length.toLocaleString("en-GB")} of ${marks.total.toLocaleString("en-GB")} shown`;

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
