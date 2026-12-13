import type { DocumentPath } from "./diagnostics.ts";

/** A range of printed text and the path of the document node it prints, as UTF-16 offsets into the text with the end exclusive. */
export interface Span {
  /** The offset of the first character. */
  readonly start: number;
  /** The offset after the last character. */
  readonly end: number;
  /** The path from the document's root to the node printed. */
  readonly path: DocumentPath;
}

/** A comment waiting for the end of the line it follows. */
interface Trailing {
  readonly path: DocumentPath;
  readonly text: string;
}

/**
 * Builds printed text and the spans of the nodes it prints. Indentation is written when a line gets its first character, so a blank line holds no spaces, and a comment that follows a statement on its line is written when the line ends.
 */
export class Writer {
  /** The text written so far. */
  public text = "";

  readonly #comment: string;

  readonly #gap: string;

  readonly #indent: string;

  #level = 0;

  #lineStart = true;

  #muted = 0;

  readonly #spans: Span[] = [];

  #trailing: Trailing | undefined;

  /**
   * Makes a writer.
   * @param indent - The text of one level of indentation.
   * @param comment - What starts a line comment in the language.
   * @param gap - The space between a statement and the comment after it on its line.
   */
  public constructor(indent: string, comment: string, gap: string) {
    this.#indent = indent;
    this.#comment = comment;
    this.#gap = gap;
  }

  /** The spans recorded, outermost first and in the order of their starts. */
  public get spans(): readonly Span[] {
    return this.#spans.toSorted((a, b) => a.start - b.start || b.end - a.end);
  }

  /**
   * Writes text on the current line.
   * @param text - Text with no line break.
   */
  public write(text: string): void {
    this.#begin();
    this.text += text;
  }

  /** Ends the line, writing the comment that follows its statement first. */
  public newline(): void {
    const trailing = this.#trailing;
    this.#trailing = undefined;
    if (trailing !== undefined) {
      this.write(this.#gap);
      this.#span(trailing.path, () => {
        this.write(this.commentText(trailing.text));
      });
    }
    this.text += "\n";
    this.#lineStart = true;
  }

  /** Takes back the line break just written, so a construct that ends with its last line's break can be followed by more of the same line (Python's `elif`) or leave the break to its caller. */
  public unbreak(): void {
    if (!this.text.endsWith("\n")) {
      throw new Error("there is no line break to take back");
    }
    this.text = this.text.slice(0, -1);
    this.#lineStart = false;
  }

  /**
   * Writes empty lines; the writer must be at the start of a line.
   * @param count - How many.
   */
  public blank(count: number): void {
    this.text += "\n".repeat(count);
  }

  /**
   * Writes a comment line of its own.
   * @param text - The comment's text.
   * @param path - The path of the comment in the document.
   */
  public commentLine(text: string, path: DocumentPath): void {
    this.#span(path, () => {
      this.write(this.commentText(text));
    });
    this.newline();
  }

  /**
   * Sets the comment written at the end of the current line.
   * @param text - The comment's text.
   * @param path - The path of the comment in the document.
   */
  public trailing(text: string, path: DocumentPath): void {
    this.#trailing = { path, text };
  }

  /** Indents the lines that follow by one level. */
  public indent(): void {
    this.#level += 1;
  }

  /** Ends the indentation of the last `indent`. */
  public dedent(): void {
    this.#level -= 1;
  }

  /**
   * Writes with a span around everything the callback writes.
   * @param path - The path of the node written.
   * @param write - Writes the node.
   */
  public node(path: DocumentPath, write: () => void): void {
    this.#span(path, write);
  }

  /**
   * Writes without recording spans, for text that repeats a node already written.
   * @param write - Writes the text.
   */
  public muted(write: () => void): void {
    this.#muted += 1;
    write();
    this.#muted -= 1;
  }

  /**
   * A comment in the language's syntax.
   * @param text - The comment's text.
   * @returns The comment, with its marker.
   */
  public commentText(text: string): string {
    return text === "" ? this.#comment : `${this.#comment} ${text}`;
  }

  #begin(): void {
    if (this.#lineStart) {
      this.text += this.#indent.repeat(this.#level);
      this.#lineStart = false;
    }
  }

  #span(path: DocumentPath, write: () => void): void {
    this.#begin();
    const start = this.text.length;
    write();
    if (this.#muted === 0) {
      this.#spans.push({ end: this.text.length, path, start });
    }
  }
}
