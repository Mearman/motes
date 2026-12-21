import { useEffect, useState } from "react";

/** What the notice reads of the service worker's registration: the workers it holds. */
export interface Workers {
  readonly active: object | null;
  readonly installing: object | null;
  readonly waiting: object | null;
}

/** What the service worker's registration reports, which a test sets before it draws the notice: whether the plugin says a version waits, and the registration it hands over. */
export const registration: { needRefresh: boolean; set: boolean[]; workers: Workers } = {
  needRefresh: true,
  /** Every value the notice has set the flag to. */
  set: [],
  workers: { active: null, installing: null, waiting: null },
};

/**
 * The stand-in for the PWA plugin's `useRegisterSW`, which exists only in a build: it reports what `registration` holds, hands its workers over as the registration once mounted, and records what the notice sets the flag to.
 * @param options - The plugin's options, of which the stand-in calls `onRegisteredSW`.
 * @param options.onRegisteredSW - Receives the registration.
 * @returns The hook's result, as far as the notice reads it.
 */
export function useRegisterSW(options: {
  readonly onRegisteredSW?: (url: string, registered: Workers) => void;
}): {
  readonly needRefresh: readonly [boolean, (next: boolean) => void];
  readonly updateServiceWorker: () => Promise<void>;
} {
  // The page passes a new callback on each render, and the plugin registers once: the first is the one called.
  const [onRegisteredSW] = useState(() => options.onRegisteredSW);
  useEffect(() => {
    onRegisteredSW?.("sw.js", registration.workers);
  }, [onRegisteredSW]);

  return {
    needRefresh: [
      registration.needRefresh,
      (next) => {
        registration.set.push(next);
        registration.needRefresh = next;
      },
    ],
    updateServiceWorker: async () => {
      await Promise.resolve();
    },
  };
}
