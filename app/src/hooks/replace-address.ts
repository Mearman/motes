/**
 * Rewrites the address's fragment in place, without a `hashchange` and without a history entry, unless the user has navigated while the new fragment was being worked out: a rewrite that landed on the page they moved to would take them back to the one they left.
 * @param produce - Works out the fragment to write, which may take time; the address it started from is read before it is called.
 * @returns Whether the fragment was written.
 */
export async function replaceAddress(produce: () => Promise<string>): Promise<boolean> {
  const startedAt = window.location.hash;
  const hash = await produce();
  if (window.location.hash !== startedAt) {
    return false;
  }
  window.history.replaceState(null, "", hash);

  return true;
}
