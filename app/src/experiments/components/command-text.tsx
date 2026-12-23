import { Fragment } from "react";
import type { ReactElement } from "react";
import { commandWord } from "./experiments.css.ts";

/** The properties of a command line's text. */
interface CommandTextProps {
  /** The command, its words apart by single spaces. */
  readonly command: string;
}

/**
 * A command line whose lines end only between its words, unless a word is longer than a line. Its text is the command's own, so it can be selected and copied.
 * @param props - The command.
 * @returns The words.
 */
export function CommandText(props: CommandTextProps): ReactElement {
  return (
    <>
      {props.command.split(" ").map((word, index) => (
        <Fragment key={`${String(index)}/${word}`}>
          {index === 0 ? undefined : " "}
          <span className={commandWord}>{word}</span>
        </Fragment>
      ))}
    </>
  );
}
