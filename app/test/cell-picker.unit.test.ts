// @vitest-environment jsdom
import { act, createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CellPicker } from "../src/components/cell-picker.tsx";
import { squareShape } from "../src/model/picture-shape.ts";
import { control, mount } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

const SLICE = { height: 4, width: 4 };
/** The name of the control that takes the keyboard to the cells. */
const NAME = "Pick a cell";

let page: Mounted;

function picker(): HTMLElement {
  page = mount(
    createElement(CellPicker, {
      cells: createRef<HTMLCanvasElement>(),
      children: undefined,
      onPick: vi.fn<() => void>(),
      shape: squareShape(SLICE),
      slice: SLICE,
    }),
  );
  const found = control(page.container, NAME);
  if (found === undefined) {
    throw new Error(`no control named ${NAME}`);
  }

  return found;
}

/** What describes a control. */
function description(of: HTMLElement): HTMLElement | null {
  return document.getElementById(of.getAttribute("aria-describedby") ?? "");
}

function press(on: HTMLElement, key: string): void {
  act(() => {
    on.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
  });
}

afterEach(() => {
  page.unmount();
});

describe("the keyboard's way to the cells of a slice", () => {
  it("has a short name, with what its keys do as its description", () => {
    const said = description(picker())?.textContent;
    expect(said).toContain("arrow keys");
    expect(said).toMatch(/with Shift \d+ at a time/u);
    expect(said).toContain("Enter");
  });

  it("shows what its keys do while it has the focus, and not over a cursor taken to where the words are", () => {
    const cells = picker();
    const keys = description(cells);
    expect(keys?.hidden).toBe(true);
    act(() => {
      cells.focus();
    });
    expect(keys?.hidden).toBe(false);
    press(cells, "ArrowDown");
    expect(keys?.hidden).toBe(true);
    press(cells, "ArrowUp");
    expect(keys?.hidden).toBe(false);
    act(() => {
      cells.blur();
    });
    expect(keys?.hidden).toBe(true);
  });
});
