import * as Blockly from "blockly/core";
import { nameEditor } from "./named-fields.ts";

/** The SVG namespace, in which the field's lines are made. */
const SVG_NS = "http://www.w3.org/2000/svg";

/** One line of a wrapped text and its drawn width. */
export interface Line {
  text: string;
  width: number;
}

/**
 * Breaks a display text into lines no wider than a width, between words, each with its measured width.
 * @param display - The text as Blockly displays it, its spaces non-breaking.
 * @param width - The widest a line may be.
 * @param measure - Measures the drawn width of a line.
 * @returns The lines, one when the whole text fits; a single word wider than the width keeps a line to itself.
 */
export function linesOf(
  display: string,
  width: number,
  measure: (line: string) => number,
): readonly Line[] {
  const whole = measure(display);
  if (whole <= width) {
    return [{ text: display, width: whole }];
  }
  const lines: Line[] = [];
  // Blockly writes the display text with non-breaking spaces so the SVG keeps them; those are where it breaks.
  for (const word of display.split(Blockly.Field.NBSP)) {
    const last = lines.at(-1);
    const joined = last === undefined ? word : `${last.text}${Blockly.Field.NBSP}${word}`;
    const joinedWidth = measure(joined);
    if (last !== undefined && joinedWidth <= width) {
      last.text = joined;
      last.width = joinedWidth;
    } else {
      lines.push({ text: word, width: measure(word) });
    }
  }

  return lines;
}

/**
 * A text field that shows its whole text, as the code views do, and breaks it between words onto further lines once it is wider than the width the renderer gives it, so a long text (a model's description) never runs past the edge of the blocks. Only the drawing wraps: the value, and so the document, is the text as typed.
 */
export class WrappingTextField extends Blockly.FieldTextInput {
  /** The widest the text is drawn before it breaks onto another line, in workspace units, the field's padding included; unbounded until the renderer sets it. */
  private wrapWidth = Number.POSITIVE_INFINITY;

  /** Whether the text was last drawn over more than one line. */
  private broken = false;

  /** Makes an empty text field that shows its whole text and is not spellchecked. */
  public constructor() {
    super("", null, { spellcheck: false });
    // Blockly cuts a long text short with an ellipsis; this field shows it all, over as many lines as it needs.
    this.maxDisplayLength = Number.MAX_SAFE_INTEGER;
  }

  /**
   * Sets the widest the field is drawn, its padding included, so that its text breaks between words onto further lines past it. A single word wider than that keeps a line to itself.
   * @param width - The width in workspace units.
   */
  public wrapTo(width: number): void {
    if (width !== this.wrapWidth) {
      this.wrapWidth = width;
      this.isDirty_ = true;
    }
  }

  /**
   * Whether the field's text, as it was last sized, breaks onto more than one line for want of width.
   * @returns True where it does.
   */
  public get wraps(): boolean {
    return this.broken;
  }

  /**
   * Updates how the field is read out once it is drawn. Blockly tries before then too, at each value the field is given and each time its block is, and finds out by catching the error its own lookup throws, whose stack trace costs more than the label.
   * @returns Whether the field is read out.
   */
  public override recomputeAriaContext(): boolean {
    return this.getSvgRoot() !== null && super.recomputeAriaContext();
  }

  /**
   * Makes the input the text is typed in.
   * @returns The input, named.
   */
  protected override widgetCreate_(): HTMLInputElement | HTMLTextAreaElement {
    const input = super.widgetCreate_();
    nameEditor(input, this);

    return input;
  }

  /**
   * Sizes the field to its text, drawn over as many lines as its wrap width needs.
   * @param margin - The padding either side, the border's when undefined.
   */
  protected override updateSize_(margin?: number): void {
    const text = this.textElement_;
    const content = this.textContent_;
    const constants = this.getConstants();
    if (text === null || content === null || constants === null) {
      this.broken = false;
      super.updateSize_(margin);

      return;
    }
    // The text is measured as one line, in the text node Blockly writes the display text to.
    text.replaceChildren(content);
    const padding =
      margin ?? (this.borderRect_ === null ? 0 : constants.FIELD_BORDER_RECT_X_PADDING);
    const display = content.nodeValue ?? "";
    const lines = linesOf(display, this.wrapWidth - padding * 2, (line) => {
      content.nodeValue = line;

      return Blockly.utils.dom.getTextSize(text).width;
    });
    content.nodeValue = display;
    this.broken = lines.length > 1;
    if (lines.length < 2) {
      super.updateSize_(margin);

      return;
    }
    const lineHeight = constants.FIELD_TEXT_HEIGHT;
    const height = Math.max(
      constants.FIELD_BORDER_RECT_HEIGHT,
      lines.length * lineHeight + constants.FIELD_BORDER_RECT_Y_PADDING * 2,
    );
    const top = (height - lines.length * lineHeight) / 2;
    text.replaceChildren(
      ...lines.map((line, index) => {
        const span = document.createElementNS(SVG_NS, "tspan");
        span.setAttribute("x", String(padding));
        // A line is placed by its middle where the renderer draws text on a central baseline, else by its baseline.
        const lineTop = top + lineHeight * index;
        span.setAttribute(
          "y",
          String(
            lineTop +
              (constants.FIELD_TEXT_BASELINE_CENTER
                ? lineHeight / 2
                : constants.FIELD_TEXT_BASELINE),
          ),
        );
        span.textContent = line.text;

        return span;
      }),
    );
    text.removeAttribute("x");
    text.removeAttribute("y");
    this.size_ = new Blockly.utils.Size(
      Math.max(...lines.map((line) => line.width)) + padding * 2,
      height,
    );
    this.positionBorderRect_();
  }
}
