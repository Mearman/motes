import { useSyncExternalStore } from "react";
import { createMyModels, KEY_PREFIX } from "./store.ts";
import type { MyModel } from "./store.ts";

/** The models the user keeps in this browser. */
export const myModels = createMyModels({
  newId: () => crypto.randomUUID(),
  now: () => Date.now(),
  storage: () => window.localStorage,
});

/** Keeps the entries as other pages of the site leave them: the browser tells this page when another changes one. Called once, as the app starts. */
export function followOtherPages(): void {
  window.addEventListener("storage", (event) => {
    // A null key says the whole storage was cleared.
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) {
      myModels.refresh();
    }
  });
}

/**
 * The entries of My models, re-rendering the caller when one changes, here or in another page of the app.
 * @returns The entries, the last saved first.
 */
export function useMyModels(): readonly MyModel[] {
  return useSyncExternalStore(myModels.subscribe, myModels.list);
}
