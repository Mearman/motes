import { createContext } from "react";

/** A change that widens the editor's place by more than it can grow on its own, such as hiding the side panel, offered as a choice when a view turned on does not fit. */
export interface MakeRoom {
  /** What the change does, as its button reads: "Hide the side panel". */
  readonly label: string;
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
  /** The wider change that can be offered, or undefined where there is none. */
  readonly makeRoom: MakeRoom | undefined;
  /** Whether the place has been measured, so that `room` and `makeRoom` are what it can give and not what it gives before it is laid out. */
  readonly measured: boolean;
}

/** How the page an editor of a model's source is docked in can widen it; undefined outside such a page, where the editor's place has a fixed width. */
export const GrowContext = createContext<Grow | undefined>(undefined);
