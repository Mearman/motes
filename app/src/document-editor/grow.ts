import { createContext } from "react";

/** A change that widens the editor's place by more than it can grow on its own, such as hiding the side panel or moving the editor to the main area. */
export interface MakeRoom {
  /** What the change does, as its button reads: "Hide the side panel". */
  readonly label: string;
  /** What else is different once it is made, as it ends the sentence that says what a button does: "with the side panel hidden". */
  readonly effect: string;
  /** How many pixels wider the editor can be made with it, counting what its place can grow on its own. */
  readonly room: number;
  /**
   * Makes the change and widens the editor by some pixels.
   * @param pixels - How many pixels wider the editor must be, at most `room`.
   */
  readonly make: (pixels: number) => void;
}

/** How the place the editor is drawn in can be made wider for another view. */
export interface Grow {
  /** How many pixels wider the editor's place can be made at once, without changing anything else. */
  readonly room: number;
  /**
   * Widens the editor's place.
   * @param pixels - How many pixels, at most `room`.
   */
  readonly widen: (pixels: number) => void;
  /** The changes that widen it further, the one that disturbs the page least first; empty where there are none. */
  readonly changes: readonly MakeRoom[];
  /** The width of the place with every other panel closed, in pixels: the widest a change to the page other than to its window could make it, and undefined until it is measured. */
  readonly widest: number | undefined;
  /**
   * Makes changes to the place that can be taken back together.
   * @param change - Makes them, with `widen` or a change's `make`.
   * @returns Takes them back.
   */
  readonly undoable: (change: () => void) => () => void;
  /** Whether the place has been measured, so that `room` and `changes` are what it can give and not what it gives before it is laid out. */
  readonly measured: boolean;
}

/** How the page an editor of a model's source is docked in can widen it; undefined outside such a page, where the editor's place has a fixed width. */
export const GrowContext = createContext<Grow | undefined>(undefined);
