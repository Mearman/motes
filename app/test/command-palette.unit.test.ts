// @vitest-environment jsdom
import { spotlight } from "@mantine/spotlight";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../src/workbench/command-palette.tsx";
import type { Command } from "../src/workbench/commands.tsx";
import { mount } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

/** What the commands and the stand-ins for what jsdom lacks do. */
function doNothing(): void {
  // The check reads the search, not what a command does.
}

const COMMANDS: readonly Command[] = [
  { group: "Help", id: "first", label: "First command", run: doNothing },
  { group: "Help", id: "second", label: "Second command", run: doNothing },
];

let palette: Mounted;

/** How long a turn of waiting lets the page's timers run, in milliseconds; the test's own limit ends a wait for what never comes. */
const TURN_MS = 20;
const SEARCH = 'input[aria-label="Search commands and models"]';

/** Waits until the palette has opened, which it does over a few of the page's frames. */
async function opened(): Promise<void> {
  if (document.querySelector(SEARCH) !== null) {
    return;
  }
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, TURN_MS);
    });
  });
  await opened();
}

/** The palette's search box. */
function search(): HTMLInputElement {
  const found = document.querySelector(SEARCH);
  if (!(found instanceof HTMLInputElement)) {
    throw new Error("the palette shows no search");
  }

  return found;
}

/**
 * Sends the search an event and lets the page draw what it brings before the next, as a browser does between the events of one key.
 * @param event - The event.
 */
function send(event: Event): void {
  act(() => {
    search().dispatchEvent(event);
  });
}

beforeEach(async () => {
  // The list of commands measures itself and scrolls to the one selected, neither of which jsdom has.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public readonly disconnect = vi.fn();

      public readonly observe = vi.fn();

      public readonly unobserve = vi.fn();
    },
  );
  Element.prototype.scrollIntoView = doNothing;
  palette = mount(createElement(CommandPalette, { commands: COMMANDS }));
  act(() => {
    spotlight.open();
  });
  await opened();
});

afterEach(() => {
  act(() => {
    spotlight.close();
  });
  palette.unmount();
  vi.unstubAllGlobals();
});

describe("the command palette's search", () => {
  it("keeps the text an input method commits when its input event comes after the composition's end, as in Firefox", async () => {
    send(new CompositionEvent("compositionstart", { bubbles: true }));
    // The browser writes the text itself, past the setter React puts on the element to see what a script writes.
    Reflect.set(HTMLInputElement.prototype, "value", "Second", search());
    send(new CompositionEvent("compositionend", { bubbles: true, data: "Second" }));
    expect(search().value).toBe("Second");
    send(new InputEvent("input", { bubbles: true, data: "Second" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(search().value).toBe("Second");
    expect(
      [...document.querySelectorAll("[data-action]")].map((action) => action.textContent),
    ).toEqual(["Second command"]);
  });
});
