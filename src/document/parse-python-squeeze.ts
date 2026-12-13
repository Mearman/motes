import { commentText } from "./parse-lezer.ts";
import type { SourceComment } from "./parse-syntax.ts";

/** A Python program prepared for the Lezer grammar, and the way back to the program's own offsets. */
export interface Squeezed {
  /** The program's comments, from its own text. */
  readonly comments: readonly SourceComment[];
  /** The offset in the program's own text of an offset in `text`. */
  readonly original: (offset: number) => number;
  /** The program without its comments and blank lines. */
  readonly text: string;
}

const QUOTES = new Set(['"', "'"]);
const TRIPLE = 3;

/**
 * The comments of a Python program, found by scanning past strings.
 * @param text - The program.
 * @returns The comments in order, each from its `#` to the end of its line.
 */
function scanComments(text: string): SourceComment[] {
  const comments: SourceComment[] = [];
  let index = 0;
  while (index < text.length) {
    const character = text.charAt(index);
    if (character === "#") {
      let end = text.indexOf("\n", index);
      end = end < 0 ? text.length : end;
      const stop = text.charAt(end - 1) === "\r" ? end - 1 : end;
      comments.push({ from: index, text: commentText(text.slice(index, stop)), to: stop });
      index = end;
    } else if (QUOTES.has(character)) {
      const long = text.startsWith(character.repeat(TRIPLE), index);
      const delimiter = long ? character.repeat(TRIPLE) : character;
      index += delimiter.length;
      while (index < text.length && !text.startsWith(delimiter, index)) {
        index += text.charAt(index) === "\\" ? 2 : 1;
        if (!long && text.charAt(index) === "\n") {
          break;
        }
      }
      index += delimiter.length;
    } else {
      index += 1;
    }
  }

  return comments;
}

/**
 * Prepares a Python program for the Lezer grammar: the comments become spaces and the lines that are then blank are removed. Lezer's Python grammar, in the version this library uses, reports errors in valid programs once a comment or a blank line is read past about four thousand characters of text, so the grammar is given the code alone; the comments are found here, with the strings scanned past, and every offset the grammar gives is mapped back.
 * @param text - The program.
 * @returns The prepared text, the comments and the mapping back.
 */
export function squeeze(text: string): Squeezed {
  const comments = scanComments(text);
  const blanked = Array.from(text);
  for (const comment of comments) {
    for (let at = comment.from; at < comment.to; at += 1) {
      blanked[at] = " ";
    }
  }
  const lines = blanked.join("").split("\n");
  const kept: string[] = [];
  const originalStarts: number[] = [];
  const squeezedStarts: number[] = [];
  let origin = 0;
  let length = 0;
  for (const line of lines) {
    if (line.trim() !== "") {
      originalStarts.push(origin);
      squeezedStarts.push(length);
      kept.push(line);
      length += line.length + 1;
    }
    origin += line.length + 1;
  }
  const original = (offset: number): number => {
    let low = 0;
    let high = squeezedStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((squeezedStarts[middle] ?? 0) <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }

    return Math.min((originalStarts[low] ?? 0) + offset - (squeezedStarts[low] ?? 0), text.length);
  };

  return { comments, original, text: `${kept.join("\n")}\n` };
}
