import { useEffect, useState } from "react";

/**
 * The fragment of the address as of the last time the user arrived at one: when the page loads, and when they edit the address or follow a link (`hashchange`). It is state and not a live read of `location.hash`, because the viewer rewrites the fragment in place with `history.replaceState`, which fires no event and must not reopen the page it is on.
 * @returns The fragment, empty or starting with `#`.
 */
export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = (): void => {
      setHash(window.location.hash);
    };
    window.addEventListener("hashchange", onChange);

    return () => {
      window.removeEventListener("hashchange", onChange);
    };
  }, []);

  return hash;
}
