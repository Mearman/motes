import type { SpanMap } from "./blockly-shape.ts";

/**
 * The block whose span holds an offset most tightly.
 * @param spans - Where each block lies, by id.
 * @param offset - An offset in the source the spans were taken from.
 * @returns The id of the innermost block holding the offset, or `undefined` when none does.
 */
export function innermostSpan(spans: SpanMap, offset: number): string | undefined {
  let best: string | undefined;
  let width = Infinity;
  for (const [id, [start, end]] of spans) {
    // A zero-width problem at the end of a block, such as a missing token, belongs to that block.
    if (
      start <= offset &&
      (offset < end || (offset === end && start === end)) &&
      end - start < width
    ) {
      best = id;
      width = end - start;
    }
  }

  return best;
}

/**
 * Keeps a view's text and the editor's source apart, so that switching or redrawing a view never changes the source: a view reports an edit only when the text it prints differs from the text it last showed, and is redrawn only when the source differs from it.
 */
export class SourceGate {
  private shownText: string;

  /**
   * Starts with the text a view first shows.
   * @param shown - The text.
   */
  public constructor(shown: string) {
    this.shownText = shown;
  }

  /** The text the view stands for. */
  public get shown(): string {
    return this.shownText;
  }

  /**
   * Takes the text a view prints after an event in it.
   * @param printed - The printed text.
   * @returns The text when it is an edit, `undefined` when it is the text already shown.
   */
  public edited(printed: string): string | undefined {
    if (printed === this.shownText) {
      return undefined;
    }
    this.shownText = printed;

    return printed;
  }

  /**
   * Whether the view must be redrawn to show a source.
   * @param source - The editor's source.
   * @returns Whether it differs from the text shown.
   */
  public needsRedraw(source: string): boolean {
    return source !== this.shownText;
  }

  /**
   * Records that the view now shows a source.
   * @param source - The source drawn.
   */
  public drew(source: string): void {
    this.shownText = source;
  }
}
