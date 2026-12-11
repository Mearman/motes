// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EditorView } from "@codemirror/view";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type { BlocksViewProps } from "../src/editor/blocks-view.tsx";
import { ModelEditor } from "../src/editor/editor.tsx";

/** What the block view was last given, recorded by a stand-in, since Blockly cannot draw in jsdom; the stand-in reports no edit of its own, as the real view does when nothing is edited. */
const blockProps: BlocksViewProps[] = [];

vi.mock("../src/editor/blocks-view.tsx", () => ({
  BlocksView: (props: BlocksViewProps): null => {
    blockProps.push(props);

    return null;
  },
}));

const LIFE = readFileSync(
  join(import.meta.dirname, "..", "..", "src", "models", "life.ts"),
  "utf8",
);
/** A model whose spacing, comments and blank lines a careless printer would change. */
const ODD = "// keep me\nconst  a=1 ;  /* and me */\n\n\n\tlet b = [ 1,2 ,];\n";

function change(): Mock<(source: string) => void> {
  return vi.fn<(source: string) => void>();
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // React reads this global to know that updates are wrapped in act.
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ addEventListener: vi.fn(), matches: false, removeEventListener: vi.fn() }),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  blockProps.length = 0;
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function tab(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (button) => button.textContent === name,
  );
  if (found === undefined) {
    throw new Error(`no ${name} tab`);
  }

  return found;
}

/** The code view's editor, found from its element. */
function codeEditor(): EditorView {
  const element = container.querySelector<HTMLElement>(".cm-editor");
  const editor = element === null ? null : EditorView.findFromDOM(element);
  if (editor === null) {
    throw new Error("no code view");
  }

  return editor;
}

describe("the model editor", () => {
  it.each([
    ["life.ts", LIFE],
    ["odd.ts", ODD],
  ])("switches views over %s without changing a character", (fileName, source) => {
    const onChange = change();
    act(() => {
      root.render(
        createElement(ModelEditor, { colourScheme: "light", fileName, onChange, source }),
      );
    });
    for (const name of ["Code", "Split", "Blocks", "Code", "Blocks", "Split"]) {
      act(() => {
        tab(name).click();
      });
      expect(tab(name).getAttribute("aria-selected")).toBe("true");
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(blockProps.every((props) => props.source === source)).toBe(true);
    expect(codeEditor().state.doc.toString()).toBe(source);
  });

  it("shows the syntax errors of broken code, which still reaches the block view", () => {
    act(() => {
      root.render(
        createElement(ModelEditor, {
          colourScheme: "dark",
          onChange: change(),
          source: "const = 1;\n",
        }),
      );
    });
    expect(container.querySelector('[role="status"]')?.textContent).toMatch(/^\d+ syntax errors?$/);
    const last = blockProps.at(-1);
    expect(last?.source).toBe("const = 1;\n");
    expect(last?.diagnostics.length).toBeGreaterThan(0);
  });

  it("reports an edit made in the code view", () => {
    const onChange = change();
    act(() => {
      root.render(
        createElement(ModelEditor, {
          colourScheme: "light",
          onChange,
          source: "a;\n",
          view: "code",
        }),
      );
    });
    act(() => {
      codeEditor().dispatch({ changes: { from: 0, insert: "b", to: 1 }, userEvent: "input.type" });
    });
    expect(onChange).toHaveBeenCalledWith("b;\n");
  });

  it("offers every registered language, the file's first", () => {
    act(() => {
      root.render(
        createElement(ModelEditor, { onChange: change(), source: "", fileName: "model.ts" }),
      );
    });
    const select = container.querySelector("select");
    expect(select?.value).toBe("ts");
    expect([...(select?.options ?? [])].map((option) => option.textContent)).toContain(
      "TypeScript",
    );
  });
});
