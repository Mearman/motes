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

/** The plugin's options, as far as the stand-in reads them. */
interface RegisterOptions {
  /** Receives the registration once the service worker is registered. */
  readonly onRegisteredSW?: (url: string, registered: Workers) => void;
}

/**
 * The stand-in for the PWA plugin's `useRegisterSW`, which exists only in a build: it starts from what `registration` holds, hands its workers over as the registration once mounted, and records what the notice sets the flag to.
 * @param options - The plugin's options, of which the stand-in calls `onRegisteredSW` with the registration.
 * @returns The hook's result, as far as the notice reads it.
 */
export function useRegisterSW(options: RegisterOptions): {
  readonly needRefresh: readonly [boolean, (next: boolean) => void];
  readonly updateServiceWorker: () => Promise<void>;
} {
  // The page passes a new callback on each render, and the plugin registers once: the first is the one called.
  const [onRegisteredSW] = useState(() => options.onRegisteredSW);
  useEffect(() => {
    onRegisteredSW?.("sw.js", registration.workers);
  }, [onRegisteredSW]);
  // The flag is React state, as the plugin's is, so setting it draws the page again.
  const [needRefresh, setNeedRefresh] = useState(registration.needRefresh);

  return {
    needRefresh: [
      needRefresh,
      (next) => {
        registration.set.push(next);
        registration.needRefresh = next;
        setNeedRefresh(next);
      },
    ],
    updateServiceWorker: async () => {
      await Promise.resolve();
    },
  };
}
