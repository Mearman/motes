// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useHash } from "../src/hooks/use-hash.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const ORIGIN = `${window.location.origin}/`;

function Shown(): ReactElement {
  return createElement("output", undefined, useHash());
}

describe("the address fragment", () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    window.history.replaceState(null, "", `${ORIGIN}#/model/life`);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(Shown));
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("follows the fragment a navigation led to", () => {
    window.history.replaceState(null, "", `${ORIGIN}#/experiments`);
    act(() => {
      window.dispatchEvent(
        new HashChangeEvent("hashchange", {
          newURL: `${ORIGIN}#/experiments`,
          oldURL: `${ORIGIN}#/model/life`,
        }),
      );
    });

    expect(container.textContent).toBe("#/experiments");
  });

  it("is not moved back by an in-place rewrite that lands before the event is handled", () => {
    window.history.replaceState(null, "", `${ORIGIN}#/run/stale`);
    act(() => {
      window.dispatchEvent(
        new HashChangeEvent("hashchange", {
          newURL: `${ORIGIN}#/experiments`,
          oldURL: `${ORIGIN}#/model/life`,
        }),
      );
    });

    expect(container.textContent).toBe("#/experiments");
  });
});
