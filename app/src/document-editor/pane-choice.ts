import { useLocalStorage } from "@mantine/hooks";
import { useSyncExternalStore } from "react";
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

/** The views an editor shows and the views a first visit's choice would show at its width, which the address compares to decide whether to name them. */
export interface ShownPanes {
  readonly shown: readonly Pane[];
  readonly byDefault: readonly Pane[];
}

let published: ShownPanes | undefined;
const listeners = new Set<() => void>();

/**
 * Publishes the views the editor shows, for the address to name.
 * @param next - The views shown, and the views the first visit's choice would show.
 */
export function publishShownPanes(next: ShownPanes | undefined): void {
  if (
    next !== undefined &&
    published !== undefined &&
    paneLetters(next.shown) === paneLetters(published.shown) &&
    paneLetters(next.byDefault) === paneLetters(published.byDefault)
  ) {
    return;
  }
  published = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * The views the editor on the page shows, re-rendering the caller when they change.
 * @returns The views, or undefined while no editor is on screen.
 */
export function useShownPanes(): ShownPanes | undefined {
  return useSyncExternalStore(subscribe, () => published);
}

/**
 * The views the editor on the page shows, as a link's `o` key: none while no editor is drawn, or while it shows what the first visit's choice would at its width, so a link of the default view stays as an earlier revision wrote it.
 * @returns The key's letters, or undefined to leave the key out.
 */
export function useLinkPanes(): string | undefined {
  const shown = useShownPanes();

  return shown === undefined ? undefined : linkLetters(shown);
}

/**
 * The views an editor shows as a link's `o` key: none when they are what the first visit's choice shows at its width.
 * @param panes - The views shown, and the views the first visit's choice would show.
 * @returns The key's letters, or undefined to leave the key out.
 */
export function linkLetters(panes: ShownPanes): string | undefined {
  const letters = paneLetters(panes.shown);

  return letters === paneLetters(panes.byDefault) ? undefined : letters;
}

/** What the editor did with a request for views: it shows them, or its width cannot hold them side by side so it shows those that fit, or it has no size yet (its source is hidden) and cannot say. */
export type ViewsOutcome = "narrow" | "shown" | "unmeasured";

/** How a request for views went, once the editor could say. */
export type ViewsResult = Exclude<ViewsOutcome, "unmeasured">;

/** Shows the views asked for, in an editor that is drawn and measured. */
type ShowViews = (wanted: readonly Pane[]) => ViewsOutcome;

/** A request that waits for an editor to be drawn and measured: the views, and who is told how it went. */
interface PendingViews {
  readonly wanted: readonly Pane[];
  readonly told: (result: ViewsResult) => void;
}

let showViews: ShowViews | undefined;
let pending: PendingViews | undefined;

/**
 * Registers the editor on the page as the one that shows the views a command asks for, or withdraws it.
 * @param next - The editor's way of showing views, or undefined when it goes.
 */
export function publishShowViews(next: ShowViews | undefined): void {
  showViews = next;
}

/**
 * Offers a request to the editor, which takes it when it is drawn and measured and otherwise leaves it waiting.
 * @param request - The request.
 */
function offer(request: PendingViews): void {
  const outcome = showViews?.(request.wanted);
  if (outcome === undefined || outcome === "unmeasured") {
    pending = request;

    return;
  }
  pending = undefined;
  request.told(outcome);
}

/** Runs the request that waited for the editor to be drawn and measured, which the editor calls once it is. */
export function runPendingViews(): void {
  const waiting = pending;
  if (waiting !== undefined) {
    offer(waiting);
  }
}

/**
 * Asks the editor on the page to show views, as the command palette's commands for the source do: at once when the editor is drawn and measured, else when it is.
 * @param wanted - The views, the least recently turned on first.
 * @param told - Called with how the request went.
 */
export function requestViews(wanted: readonly Pane[], told: (result: ViewsResult) => void): void {
  offer({ told, wanted });
}
