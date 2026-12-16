import * as Blockly from "blockly/core";
import { describe, expect, it } from "vitest";
import { linesOf } from "../src/blocks/wrapping-text-field.ts";

/** The width of each character of the measured text, in workspace units, so a line's width is its length times this. */
const CHARACTER = 10;

/**
 * Measures a line as so many characters of one width.
 * @param line - The line.
 * @returns Its width.
 */
function measure(line: string): number {
  return line.length * CHARACTER;
}

/**
 * A text as Blockly displays it, its spaces non-breaking.
 * @param text - The text.
 * @returns The display text.
 */
function display(text: string): string {
  return text.replaceAll(" ", Blockly.Field.NBSP);
}

/**
 * The lines of a text, written with plain spaces.
 * @param text - The text.
 * @param width - The widest a line may be.
 * @returns Each line's text.
 */
function lines(text: string, width: number): readonly string[] {
  return linesOf(display(text), width, measure).map((line) =>
    line.text.replaceAll(Blockly.Field.NBSP, " "),
  );
}

describe("linesOf", () => {
  it("keeps a text that fits on one line", () => {
    expect(lines("a short title", "a short title".length * CHARACTER)).toEqual(["a short title"]);
  });

  it("breaks a longer text between words, filling each line as far as it fits", () => {
    expect(lines("one two three four five", "one two".length * CHARACTER)).toEqual([
      "one two",
      "three",
      "four",
      "five",
    ]);
    expect(lines("one two three four five", "one two three".length * CHARACTER)).toEqual([
      "one two three",
      "four five",
    ]);
  });

  it("gives a word wider than a line a line of its own, without cutting it", () => {
    expect(lines("a incomprehensibilities b", "a b".length * CHARACTER)).toEqual([
      "a",
      "incomprehensibilities",
      "b",
    ]);
  });

  it("measures each line, and loses no word", () => {
    const text = "A life-like automaton on a four-dimensional torus with a Bays rule.";
    const width = "A life-like automaton".length * CHARACTER;
    const found = linesOf(display(text), width, measure);
    expect(found.every((line) => line.width === measure(line.text))).toBe(true);
    expect(found.every((line) => line.width <= width)).toBe(true);
    expect(found.map((line) => line.text).join(Blockly.Field.NBSP)).toBe(display(text));
  });
});
