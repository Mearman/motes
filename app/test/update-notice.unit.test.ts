// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetFor } from "../../test/support/test-budget.ts";
import { registration } from "./support/pwa-register.ts";
import { stubMatchMedia, themed } from "./themed.ts";

/** A worker the registration holds as active, which controls the page once it has claimed it. */
const ACTIVE = { state: "activated" };
/** A worker installed and waiting to activate. */
const WAITING = { state: "installed" };
/** What drawing the notice once costs on an idle host in milliseconds, the slowest of repeated runs: the first draw of the file, which imports the notice's module (170 ms). */
const MS_PER_DRAW = 170;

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
  registration.workers = { active: ACTIVE, installing: null, waiting: WAITING };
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

// Each check draws the notice once.
describe("the notice of a new version", { timeout: budgetFor(1, MS_PER_DRAW) }, () => {
  it("offers none for a worker waiting beside an active one to a page that no worker controls, which runs nothing old", async () => {
    control(null);
    await drawNotice();

    expect(container.querySelector('[data-testid="update-prompt"]')).toBeNull();
    expect(registration.set).toContain(false);
  });

  it("offers none for the first install's worker, which the plugin finds waiting and which takes the page over before the notice is drawn, as Firefox does on a reload during the first install", async () => {
    // What `e2e/update-first-visit.e2e.spec.ts` recorded in Firefox when the notice showed: the page's registration resolved once the install had ended, with its worker waiting, and the worker had activated and claimed the page since.
    control(ACTIVE);
    registration.workers = { active: ACTIVE, installing: null, waiting: null };
    await drawNotice();

    expect(container.querySelector('[data-testid="update-prompt"]')).toBeNull();
    expect(registration.set).toContain(false);
  });

  it("offers none for the first install's worker in the moment it waits before activating, with no version active", async () => {
    control(null);
    registration.workers = { active: null, installing: null, waiting: WAITING };
    await drawNotice();

    expect(container.querySelector('[data-testid="update-prompt"]')).toBeNull();
    expect(registration.set).toContain(false);
  });

  it("offers the waiting version to a page that a worker controls", async () => {
    control(ACTIVE);
    await drawNotice();

    expect(container.querySelector('[data-testid="update-prompt"]')?.textContent).toContain(
      "A new version is available.",
    );
    expect(registration.set).toEqual([]);
  });
});
