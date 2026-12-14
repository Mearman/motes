import { useLocalStorage } from "@mantine/hooks";
import { PANES } from "./controller.ts";
import type { Pane } from "./controller.ts";
import { paneLetters } from "./panes.ts";

/** Where the views chosen and their widths are kept between visits. */
export const PANE_KEYS = { panes: "motes-layout-panes", sizes: "motes-layout-pane-sizes" } as const;

/** Every view chosen, the least recently turned on first, so the blocks are kept longest: what a first visit shows where it fits. */
export const DEFAULT_CHOSEN: readonly Pane[] = ["python", "typescript", "blocks"];

function isPane(value: string): value is Pane {
  return PANES.some((pane) => pane === value);
}

/**
 * The views chosen, read from storage: the stored names that are views, or the first visit's choice when none is.
 * @param stored - The stored text, names joined by commas.
 * @returns The views, the least recently chosen first.
 */
export function chosenOf(stored: string): readonly Pane[] {
  const panes = [...new Set(stored.split(",").filter(isPane))];

  return panes.length > 0 ? panes : DEFAULT_CHOSEN;
}

/**
 * The views chosen, kept between visits and shared by everything that reads them in the page: the editor that shows them and the address that names them.
 * @returns The views, the least recently chosen first, and a setter.
 */
export function usePaneChoice(): readonly [readonly Pane[], (next: readonly Pane[]) => void] {
  const [stored, setStored] = useLocalStorage({
    defaultValue: DEFAULT_CHOSEN.join(","),
    getInitialValueInEffect: false,
    key: PANE_KEYS.panes,
  });

  return [
    chosenOf(stored),
    (next) => {
      setStored(next.join(","));
    },
  ];
}

/**
 * The views a link names, as its `o` key: none when they are the first visit's choice, which a window shows as far as it fits without being told.
 * @param chosen - The views chosen.
 * @returns The key's letters, or undefined to leave the key out.
 */
export function linkPanes(chosen: readonly Pane[]): string | undefined {
  const letters = paneLetters(chosen);

  return letters === paneLetters(DEFAULT_CHOSEN) ? undefined : letters;
}
