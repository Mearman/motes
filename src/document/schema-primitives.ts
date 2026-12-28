import * as z from "zod/mini";
import {
  CONSTANT_NAME_PATTERN,
  IDENTIFIER_PATTERN,
  NAME_PATTERN,
  SINGLE_LINE_PATTERN,
} from "./identifiers.ts";

export const identifier = z.string().check(z.regex(IDENTIFIER_PATTERN));
/** The name of a parameter or a metric. */
export const camelName = z.string().check(z.regex(NAME_PATTERN));
/** The name of a constant. */
export const constantName = z.string().check(z.regex(CONSTANT_NAME_PATTERN));
export const singleLine = z.string().check(z.regex(SINGLE_LINE_PATTERN));
export const count = z.int().check(z.gte(0));

/**
 * What a source file keeps beside the meaning of a statement or declaration, so a comment or a blank line survives every direction: `c` the comment lines above it, `b` the count of blank lines before it, `t` a comment after it on the same line.
 */
export const triviaSchema = z.strictObject({
  b: z.optional(count),
  c: z.optional(z.array(singleLine)),
  t: z.optional(singleLine),
});
export const trivia = z.optional(triviaSchema);
/** The comment lines and blank lines kept beside a statement or declaration. */
export type Trivia = z.infer<typeof triviaSchema>;
