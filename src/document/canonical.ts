import { fnv1a64 } from "../web/digest.ts";
import { utf8Encode } from "../web/utf8.ts";
import type { MotesDocument } from "./schema.ts";

/** The member that holds block positions, which no printer reads and the identity of a document leaves out. */
const LAYOUT_KEY = "ui";

function render(value: unknown): string {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("A document holds only finite numbers.");
    }

    // ECMAScript prints a number as the shortest text that reads back as the same double, the same in every engine; JSON.stringify prints negative zero as 0, which is the value's one form.
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(render).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const members = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, member]) => `${JSON.stringify(key)}:${render(member)}`);

    return `{${members.join(",")}}`;
  }
  throw new TypeError("A document holds only JSON values.");
}

/**
 * The document as canonical JSON: members sorted by key in UTF-16 code unit order, no whitespace, numbers and strings as ECMAScript prints them. Two documents with the same content give the same text whatever order their members were built in.
 * @param document - A valid document.
 * @returns The text, including the block positions.
 * @throws TypeError when the document holds a value that is not JSON, such as a number that is not finite.
 */
export function canonicalJson(document: MotesDocument): string {
  return render(document);
}

/**
 * The canonical JSON of what a document means: everything but the block positions, so moving a block never changes it. This is the text that is hashed and compared.
 * @param document - A valid document.
 * @returns The text.
 * @throws TypeError as `canonicalJson`.
 */
export function identityJson(document: MotesDocument): string {
  return render(Object.fromEntries(Object.entries(document).filter(([key]) => key !== LAYOUT_KEY)));
}

/**
 * The hash of a document's identity: equal documents (comments and blank lines included, block positions not) hash equal in every engine, and the share link and the code views compare by it.
 * @param document - A valid document.
 * @returns The 64-bit FNV-1a hash of `identityJson` as 16 lower-case hex digits.
 * @throws TypeError as `canonicalJson`.
 */
export function documentHash(document: MotesDocument): string {
  return fnv1a64(utf8Encode(identityJson(document)));
}
