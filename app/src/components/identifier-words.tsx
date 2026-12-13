import { Fragment } from "react";
import type { ReactElement } from "react";

/** A word of an identifier and where it starts in the identifier, which keys it among words that repeat. */
export interface IdentifierWord {
  readonly at: number;
  readonly word: string;
}

/**
 * Splits an identifier into its words, where a reader would break it: before a capital that follows a small letter or a digit, as camelCase starts its next word, and after an underscore or a hyphen.
 * @param name - The identifier.
 * @returns Its words in order, which join back to the identifier.
 */
export function identifierWords(name: string): readonly IdentifierWord[] {
  const words = name.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[_-])/u);

  return words.map((word, index) => ({
    at: words.slice(0, index).reduce((length, before) => length + before.length, 0),
    word,
  }));
}

/** What {@link IdentifierText} shows. */
export interface IdentifierTextProps {
  /** The identifier to show. */
  readonly name: string;
}

/**
 * An identifier set as text that wraps only between its words, never inside one: a break opportunity between each pair of words and none elsewhere.
 * @param props - The identifier to show.
 * @returns The identifier's words with a break opportunity between each.
 */
export function IdentifierText(props: IdentifierTextProps): ReactElement {
  return (
    <>
      {identifierWords(props.name).map(({ at, word }) => (
        <Fragment key={at}>
          {at > 0 ? <wbr /> : undefined}
          {word}
        </Fragment>
      ))}
    </>
  );
}
