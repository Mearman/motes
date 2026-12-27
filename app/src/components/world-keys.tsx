import type { ReactElement } from "react";
import { worldKeys, worldKeysBesideTools } from "./world-keys.css.ts";

/** The share of the world's height, from its top, past which what the keys move stands where the words are drawn. */
const LOWER_EDGE = 0.75;

/** The properties of {@link WorldKeys}. */
interface WorldKeysProps {
  /** Where the cursor or the crosshair the keys move stands, as a share of the world's height from its top; undefined while none is shown. */
  readonly at: number | undefined;
  /** Whether the camera's tools are drawn over the world too. */
  readonly besideTools: boolean;
  /** Whether the world has the keyboard's focus. */
  readonly focused: boolean;
  /** The element's id, by which the control that takes the focus names it as its description. */
  readonly id: string;
  /** What the keys do. */
  readonly text: string;
}

/**
 * What the keys do to the world, shown over it while it has the keyboard's focus and always there as its control's description. It gives way to a cursor moved to where it is drawn.
 * @param props - The words, where the cursor stands and whether the world has the focus.
 * @returns The words.
 */
export function WorldKeys(props: WorldKeysProps): ReactElement {
  const { at, besideTools, focused, id, text } = props;

  return (
    <span
      className={besideTools ? worldKeysBesideTools : worldKeys}
      data-testid="world-keys"
      hidden={!focused || (at !== undefined && at > LOWER_EDGE)}
      id={id}
    >
      {text}
    </span>
  );
}
