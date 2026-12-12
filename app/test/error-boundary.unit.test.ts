// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Contained, describeError } from "../src/components/error-boundary.tsx";
import { stubMatchMedia, themed } from "./themed.ts";

let container: HTMLDivElement;
let root: Root;
/** Whether the stand-in part throws when drawn. */
let broken = true;

/**
 * A part of the page that throws while it is broken.
 * @returns The part.
 */
function Part(): ReactElement {
  if (broken) {
    throw new RangeError("Identifier is not a Python syntax kind");
  }

  return createElement("p", null, "drawn");
}

/**
 * The button with a given name.
 * @param name - Its text.
 * @returns The button.
 */
function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((each) => each.textContent === name);
  if (found === undefined) {
    throw new Error(`no ${name} button`);
  }

  return found;
}

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  // React reports an error a boundary caught on the console; the test checks what the page shows instead.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  stubMatchMedia();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  broken = true;
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

describe("a contained part of the page", () => {
  it("shows the error a part throws in its place, keeping the rest of the page, and draws it again on Try again", () => {
    const onRetry = vi.fn<() => void>();
    act(() => {
      root.render(
        themed(
          createElement(
            "main",
            null,
            createElement("h1", null, "Flocking"),
            createElement(Contained, {
              children: createElement(Part),
              name: "The editor",
              onRetry,
            }),
          ),
        ),
      );
    });
    expect(container.querySelector("h1")?.textContent).toBe("Flocking");
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("The editor stopped");
    expect(alert?.textContent).toContain("Identifier is not a Python syntax kind");
    broken = false;
    act(() => {
      button("Try again").click();
    });
    expect(onRetry).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("drawn");
  });

  it.each([
    "Failed to fetch dynamically imported module: https://example.com/assets/model-source-old.js",
    "error loading dynamically imported module: https://example.com/assets/model-source-old.js",
    "Importing a module script failed.",
  ])("says reloading fetches code that did not load: %s", (message) => {
    expect(describeError(new TypeError(message))).toContain(
      "reloading the page fetches the new version",
    );
  });

  it("gives any other error its own message", () => {
    expect(describeError(new RangeError("out of range"))).toBe("out of range");
  });
});
