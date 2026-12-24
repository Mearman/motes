// @vitest-environment jsdom
import { ModalsProvider } from "@mantine/modals";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentModel } from "../src/components/document-model.tsx";
import { MyModelsPage } from "../src/components/my-models-page.tsx";
import { BLANK_DOCUMENT } from "../src/my-models/blank.ts";
import { myModels } from "../src/my-models/my-models.ts";
import { KEY_PREFIX } from "../src/my-models/store.ts";
import { openRoute } from "../src/open.ts";
import { LayoutProvider } from "../src/workbench/layout.tsx";
import { control, mount, press } from "./support/mount.ts";
import { PageWorker } from "./support/page-worker.ts";
import type { Mounted } from "./support/mount.ts";

// The gallery's pictures are drawn in a worker, which is not under test.
vi.mock("../src/components/thumbnail.tsx", () => ({ Thumbnail: () => null }));
// The editor is loaded apart from the page and is not under test.
vi.mock("../src/components/model-source.tsx", () => ({ DocumentSource: () => null }));
/** A moment whose day and month differ in British and American order. */
const SAVED_AT = new Date("2031-02-03T16:05:00").getTime();
/** How long a turn of waiting lets the page's timers run, in milliseconds; the test's own limit ends a wait for what never comes. */
const TURN_MS = 20;
/** An entry cut short, as a full disk leaves one. */
const BROKEN = '{"document":{"name":"windmi';

let page: Mounted;

function openPage(): void {
  page = mount(createElement(ModalsProvider, null, createElement(MyModelsPage)));
}

/**
 * Waits until the page shows what a timer or a program's loading brings.
 * @param shown - Whether it does.
 */
async function until(shown: () => boolean): Promise<void> {
  if (shown()) {
    return;
  }
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, TURN_MS);
    });
  });
  await until(shown);
}

/** Whether a control can be pressed. */
function ready(within: ParentNode, name: string): boolean {
  const found = control(within, name);

  return found instanceof HTMLButtonElement && !found.disabled;
}

beforeEach(() => {
  vi.stubGlobal("Worker", PageWorker);
  window.localStorage.clear();
  myModels.refresh();
});

afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("My models", () => {
  it("leads from its head to the field that takes pasted code", async () => {
    openPage();
    expect(control(page.container, "New block model")).toBeDefined();
    await press(page.container, "Paste or import");
    expect(document.activeElement).toBe(page.container.querySelector("textarea"));
  });

  it("says when a model was saved with the day first, whatever the browser's language", () => {
    window.localStorage.setItem(
      `${KEY_PREFIX}dated`,
      JSON.stringify({ document: BLANK_DOCUMENT, saved: SAVED_AT, version: 1 }),
    );
    myModels.refresh();
    openPage();
    expect(page.container.textContent).toContain("Saved 3 Feb 2031, 16:05");
  });

  it("gives what was saved of a model it cannot read as a file, exactly as it was saved", async () => {
    window.localStorage.setItem(`${KEY_PREFIX}broken`, BROKEN);
    myModels.refresh();
    openPage();
    const files: Readonly<Blob>[] = [];
    // jsdom has no addresses for files, so what one would lead to is kept here.
    vi.stubGlobal(
      "URL",
      class extends URL {
        public static override createObjectURL(file: Readonly<Blob>): string {
          files.push(file);

          return "blob:saved";
        }

        public static override revokeObjectURL(): void {
          // There is nothing to release.
        }
      },
    );
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click(
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    await press(page.container, "Download the saved data of broken");
    expect(names).toEqual(["motes-model-broken.json"]);
    expect(await files[0]?.text()).toBe(BROKEN);
  });

  it("puts the focus on the list's heading once a model is deleted, since its button has gone", async () => {
    myModels.add(BLANK_DOCUMENT);
    openPage();
    await press(page.container, "Delete My model");
    await until(() => ready(document, "Delete the model"));
    await press(document, "Delete the model");
    // The dialog gives the focus back as it closes, so the focus is read once it has gone.
    await until(() => document.querySelector('[role="dialog"]') === null);
    expect(control(page.container, "Delete My model")).toBeUndefined();
    expect(document.activeElement?.textContent).toBe("Saved");
  });
});

describe("saving a model from its page", () => {
  it("puts the focus on what takes the button's place", async () => {
    const opened = await openRoute({ kind: "new-model" }, myModels.find);
    if (opened.kind !== "document") {
      throw new Error("the blank model did not open");
    }
    page = mount(createElement(LayoutProvider, null, createElement(DocumentModel, { opened })));
    await until(() => ready(page.container, "Save to My models"));
    await press(page.container, "Save to My models");
    expect(control(page.container, "Save to My models")).toBeUndefined();
    expect(myModels.list()).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe("In My models");
  });
});

/**
 * Opens a model on a phone.
 * @param blank - Whether it is the blank model a user begins with, or one kept in My models.
 */
async function openOnPhone(blank: boolean): Promise<void> {
  const saved = myModels.add(BLANK_DOCUMENT);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const opened = await openRoute(
    blank ? { kind: "new-model" } : { id: saved.id, kind: "my-model", state: undefined },
    myModels.find,
  );
  if (opened.kind !== "document") {
    throw new Error("the model did not open");
  }
  page = mount(createElement(LayoutProvider, null, createElement(DocumentModel, { opened })), {
    narrow: true,
  });
}

/** The names of the panes a phone shows: the world or the source. */
function shownPanes(): readonly (string | null)[] {
  return [...page.container.querySelectorAll("section[aria-label$=pane]:not([hidden])")].map(
    (pane) => pane.getAttribute("aria-label"),
  );
}

describe("a model of the user's own on a phone", () => {
  it("opens on its blocks while it is blank, since its world has nothing to show yet", async () => {
    await openOnPhone(true);
    expect(shownPanes()).toEqual(["Source pane"]);
    expect(page.container.textContent).toContain("Start with a rule");
  });

  it("opens on its world once it holds a model", async () => {
    await openOnPhone(false);
    expect(shownPanes()).toEqual(["Model pane"]);
  });
});
