import { canonicalJson } from "@mearman/motes/document";
import type { CheckResult, MotesDocument } from "@mearman/motes/document";

/**
 * Decides which readings of the blocks are edits to report: a valid document that differs from the one last drawn or reported, any invalid draft, and the first valid document after an invalid draft even when it is the one last reported, as an undo back to it is, so whoever holds the findings learns they are gone.
 */
export class EditGate {
  private seen: string;

  private invalid = false;

  /**
   * Starts from the document first drawn.
   * @param document - The document.
   */
  public constructor(document: MotesDocument) {
    this.seen = canonicalJson(document);
  }

  /**
   * Whether a document from outside differs from the one the blocks stand for, so the blocks must be drawn again.
   * @param document - The document.
   * @returns Whether it differs.
   */
  public differs(document: MotesDocument): boolean {
    return canonicalJson(document) !== this.seen;
  }

  /**
   * Records that the blocks were drawn from a document.
   * @param document - The document.
   */
  public drew(document: MotesDocument): void {
    this.seen = canonicalJson(document);
    this.invalid = false;
  }

  /**
   * Takes what the blocks read back as after an event.
   * @param result - The draft, checked.
   * @returns Whether it is an edit to report.
   */
  public report(result: CheckResult): boolean {
    if (!result.ok) {
      this.invalid = true;

      return true;
    }
    const text = canonicalJson(result.document);
    if (text === this.seen && !this.invalid) {
      return false;
    }
    this.seen = text;
    this.invalid = false;

    return true;
  }
}
