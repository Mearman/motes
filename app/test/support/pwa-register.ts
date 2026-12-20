/** What the service worker's registration reports, which a test sets before it draws the notice: whether a version waits. */
export const registration: { needRefresh: boolean; set: boolean[] } = {
  needRefresh: true,
  /** Every value the notice has set the flag to. */
  set: [],
};

/**
 * The stand-in for the PWA plugin's `useRegisterSW`, which exists only in a build: it reports what `registration` holds and records what the notice sets the flag to.
 * @returns The hook's result, as far as the notice reads it.
 */
export function useRegisterSW(): {
  readonly needRefresh: readonly [boolean, (next: boolean) => void];
  readonly updateServiceWorker: () => Promise<void>;
} {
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
