import { useEffect, useState } from "react";

/**
 * The fragment of the address as of the last time the user arrived at one: when the page loads, and when they edit the address or follow a link (`hashchange`). It is state and not a live read of `location.hash`, because the viewer rewrites the fragment in place with `history.replaceState`, which fires no event and must not reopen the page it is on.
 * @returns The fragment, empty or starting with `#`.
 */
export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    // The fragment the navigation led to, never a fresh read of the address: the viewer rewrites the fragment in place, and a rewrite that lands between the navigation and this event would otherwise be taken for the page the user chose.
    const onChange = (event: HashChangeEvent): void => {
      setHash(new URL(event.newURL).hash);
    };
    window.addEventListener("hashchange", onChange);

    return () => {
      window.removeEventListener("hashchange", onChange);
    };
  }, []);

  return hash;
}
