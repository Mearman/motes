// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registration } from "./support/pwa-register.ts";
import { stubMatchMedia, themed } from "./themed.ts";

let container: HTMLDivElement;
let root: Root;

/**
 * Sets the service worker controlling the page, which the notice reads.
 * @param controller - The controlling worker, or null for a page that none controls.
 */
function control(controller: object | null): void {
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { controller } });
}

/**
 * Draws the notice's hook and status, as the app's page does.
 */
async function drawNotice(): Promise<void> {
  vi.stubGlobal("__MOTES_PYTHON_RUNTIME__", { files: [{ bytes: 1 }] });
  const { UpdateStatus, useUpdateNotice } = await import("../src/components/update-prompt.tsx");
  const Page = (): ReactElement => {
    useUpdateNotice();

    return createElement(UpdateStatus);
  };
  await act(async () => {
    root.render(themed(createElement(Page)));
    await Promise.resolve();
  });
}

beforeEach(() => {
  // React reads this global to know it is running under a test that wraps its updates in `act`.
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    configurable: true,
    value: true,
  });
  stubMatchMedia();
  registration.needRefresh = true;
  registration.set = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe("the notice of a new version", () => {
  it("offers none for a worker left waiting beside a page that no worker controls, as a reload during the first install leaves", async () => {
    control(null);
    await drawNotice();

    expect(container.querySelector('[data-testid="update-prompt"]')).toBeNull();
    expect(registration.set).toContain(false);
  });

  it("offers the waiting version to a page that a worker controls", async () => {
    control({});
    await drawNotice();

    expect(container.querySelector('[data-testid="update-prompt"]')?.textContent).toContain(
      "A new version is available.",
    );
    expect(registration.set).toEqual([]);
  });
});
