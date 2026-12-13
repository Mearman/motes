import { Rejection } from "./parse-syntax.ts";
import type { Range, SourceComment } from "./parse-syntax.ts";

/** A comment on a line of its own, and the blank lines before it. */
export interface Standalone {
  /** The blank lines directly before the comment. */
  readonly blank: number;
  /** The comment. */
  readonly comment: SourceComment;
}

/** What stands before a statement or a declaration: the comments above it that belong to it and the blank lines before them, and the comments that stand alone before those. */
export interface Leading {
  /** The comment lines directly above, which are the statement's own. */
  readonly above: readonly SourceComment[];
  /** The blank lines before the comments above, or before the statement when there are none. */
  readonly blank: number;
  /** The comments that stand alone, each a statement of its own where the language of the document has one. */
  readonly standalone: readonly Standalone[];
}

const BREAK = /[\n\r\u2028\u2029]/u;

/**
 * Which comments of a text have been given a place in the document, and where the lines of the text are. The parsers lay out the statements of a block one by one and each claims the comments around it; whatever stays unclaimed has no place in the document.
 */
export class Layout {
  readonly #claimed = new Set<SourceComment>();

  readonly #comments: readonly SourceComment[];

  readonly #lineStarts: readonly number[];

  readonly #text: string;

  /**
   * Starts with no comment claimed.
   * @param text - The text.
   * @param comments - Its comments, in order.
   */
  public constructor(text: string, comments: readonly SourceComment[]) {
    this.#text = text;
    this.#comments = comments;
    this.#lineStarts = [0, ...Array.from(text.matchAll(/\n/gu), (match) => match.index + 1)];
  }

  /**
   * The line of an offset.
   * @param offset - An offset into the text.
   * @returns The line, counted from 0.
   */
  public lineOf(offset: number): number {
    let low = 0;
    let high = this.#lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.#lineStarts[middle] ?? 0) <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }

    return low;
  }

  /**
   * The column of an offset.
   * @param offset - An offset into the text.
   * @returns The column, counted from 0 in UTF-16 units.
   */
  public columnOf(offset: number): number {
    return offset - (this.#lineStarts[this.lineOf(offset)] ?? 0);
  }

  /**
   * The comments no statement or declaration has claimed.
   * @returns The comments in order.
   */
  public unclaimed(): readonly SourceComment[] {
    return this.#comments.filter((comment) => !this.#claimed.has(comment));
  }

  /**
   * Gives a comment its place.
   * @param comment - The comment.
   * @returns The comment.
   * @throws Rejection when its text spans lines, which a document's comment cannot.
   */
  public claim(comment: SourceComment): SourceComment {
    if (BREAK.test(comment.text)) {
      throw new Rejection(
        comment,
        "a comment over several lines",
        "a comment over several lines is not part of the motes dialect; write one comment per line",
      );
    }
    this.#claimed.add(comment);

    return comment;
  }

  /**
   * What stands before a statement or declaration, claiming the comments that are its own.
   * @param cursor - The offset after what came before it: the opening of its block, or the end of the statement before.
   * @param item - The statement or declaration.
   * @param form - `strict` keeps a comment that stands apart (a blank line between it and the statement) as a comment of its own, as a block of statements can; `merged` gives every comment above to the statement, with every blank line before them, as the declarations of a program must.
   * @param first - Whether it is the first of its block, which may start on the line of the opening brace.
   * @returns The comments and blank lines before it.
   * @throws Rejection when it starts on the line the statement before it ends on.
   */
  public leading(cursor: number, item: Range, form: "merged" | "strict", first: boolean): Leading {
    const before = this.lineOf(cursor);
    const start = this.lineOf(item.from);
    if (start === before && !first) {
      throw new Rejection(
        item,
        "two statements on one line",
        "two statements on one line are not part of the motes dialect; put each statement on its own line",
      );
    }
    const found = this.#comments
      .filter(
        (comment) =>
          !this.#claimed.has(comment) &&
          comment.from >= cursor &&
          comment.to <= item.from &&
          this.lineOf(comment.from) > before &&
          this.#ownLine(comment),
      )
      .map((comment) => this.claim(comment));
    const elements: Standalone[] = [];
    let line = before;
    for (const comment of found) {
      const at = this.lineOf(comment.from);
      elements.push({ blank: Math.max(at - line - 1, 0), comment });
      line = this.lineOf(comment.to);
    }
    const last = Math.max(start - line - 1, 0);
    if (form === "merged") {
      return {
        above: found,
        blank: elements.reduce((sum, element) => sum + element.blank, last),
        standalone: [],
      };
    }
    if (last > 0 || elements.length === 0) {
      return { above: [], blank: last, standalone: elements };
    }
    let begin = elements.length - 1;
    while (begin > 0 && elements[begin]?.blank === 0) {
      begin -= 1;
    }
    const run = elements.slice(begin);

    return {
      above: run.map((element) => element.comment),
      blank: run[0]?.blank ?? 0,
      standalone: elements.slice(0, begin),
    };
  }

  /**
   * The comment at the end of a statement's first line, which is claimed.
   * @param head - Where the statement's first line ends: after its opening brace or colon, or its own end.
   * @returns The comment, or `undefined`.
   */
  public trailing(head: number): SourceComment | undefined {
    const line = this.lineOf(head);
    const found = this.#comments.find(
      (comment) =>
        !this.#claimed.has(comment) &&
        comment.from >= head &&
        this.lineOf(comment.from) === line &&
        this.#text.slice(head, comment.from).trim() === "",
    );

    return found === undefined ? undefined : this.claim(found);
  }

  /**
   * The comments that stand alone after the last statement of a block, up to its end, claimed.
   * @param cursor - The offset after the last statement, or after the block's opening when it holds none.
   * @param limit - The offset the block's region ends at: its closing brace, or where the next statement of an enclosing block starts.
   * @param column - For an indented block, the column its statements start at: a comment further left belongs to an enclosing block and ends the search.
   * @returns The comments, each with the blank lines before it.
   */
  public closing(cursor: number, limit: number, column: number | undefined): Standalone[] {
    const found: Standalone[] = [];
    let line = this.lineOf(cursor);
    for (const comment of this.#comments) {
      if (
        this.#claimed.has(comment) ||
        comment.from < cursor ||
        comment.to > limit ||
        this.lineOf(comment.from) <= line ||
        !this.#ownLine(comment)
      ) {
        continue;
      }
      if (column !== undefined && this.columnOf(comment.from) < column) {
        break;
      }
      const at = this.lineOf(comment.from);
      found.push({ blank: Math.max(at - line - 1, 0), comment: this.claim(comment) });
      line = this.lineOf(comment.to);
    }

    return found;
  }

  #ownLine(comment: SourceComment): boolean {
    const start = this.#lineStarts[this.lineOf(comment.from)] ?? 0;

    return this.#text.slice(start, comment.from).trim() === "";
  }
}
