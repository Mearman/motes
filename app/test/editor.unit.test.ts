// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { EditorView } from "@codemirror/view";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { PaletteSupersededError } from "@mearman/motes/blocks";
import type { ApiTypes, LoadAsset, PaletteService } from "@mearman/motes/blocks";
import type { BlocksViewProps } from "../src/editor/blocks-view.tsx";
import { ModelEditor } from "../src/editor/editor.tsx";
import { stubMatchMedia, themed } from "./themed.ts";

/** What the block view was last given, recorded by a stand-in, since Blockly cannot draw in jsdom; the stand-in reports no edit of its own, as the real view does when nothing is edited. */
const blockProps: BlocksViewProps[] = [];

vi.mock("../src/editor/blocks-view.tsx", () => ({
  BlocksView: (props: BlocksViewProps): null => {
    blockProps.push(props);

    return null;
  },
}));

const LIFE = readFileSync(
  join(import.meta.dirname, "..", "..", "examples", "typescript", "life.ts"),
  "utf8",
);
const LIFE_PYTHON = readFileSync(
  join(import.meta.dirname, "..", "..", "examples", "python", "life.py"),
  "utf8",
);
const resolveAsset = createRequire(import.meta.url).resolve;
/** Reads a parser's files from the installed packages, as the build serves them to the browser. */
const loadAsset: LoadAsset = async (path) => new Uint8Array(await readFile(resolveAsset(path)));

const STUBS = join(import.meta.dirname, "..", "..", "crates", "motes-py", "python", "motes");
/** The declarations the palettes check against: the Python package's stubs, at the paths the app serves them from, and no TypeScript library, since a program's own names are enough to fill the palette. */
const API_TYPES: ApiTypes = {
  libraries: {},
  modules: Object.fromEntries(
    readdirSync(STUBS)
      .filter((name) => name.endsWith(".pyi"))
      .map((name) => [`/motes/${name}`, readFileSync(join(STUBS, name), "utf8")]),
  ),
};
/** How long to wait for a palette to be checked: the editor waits for the source to settle, then loads a language's checker, which for Python means its parser and stubs. */
const PALETTE_WAIT_MS = 30_000;
/** Long enough for the editor to check the palette again after a change of language: it waits half a second for the source to settle, then checks. */
const PALETTE_RECHECK_MS = 2000;
/** A test that waits for two palettes, the first language's and then the next one's. */
const PALETTE_TEST_MS = PALETTE_WAIT_MS * 2;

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
  stubMatchMedia();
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

/**
 * The view switch's option with a given name.
 * @param name - The option's label.
 * @returns Its radio button.
 */
function tab(name: string): HTMLInputElement {
  const label = [...container.querySelectorAll("label")].find((each) => each.textContent === name);
  const found =
    label === undefined
      ? null
      : container.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`);
  if (found === null) {
    throw new Error(`no ${name} view`);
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
        themed(
          createElement(ModelEditor, {
            loadAsset,
            colourScheme: "light",
            fileName,
            onChange,
            source,
          }),
        ),
      );
    });
    for (const name of ["Code", "Split", "Blocks", "Code", "Blocks", "Split"]) {
      act(() => {
        tab(name).click();
      });
      expect(tab(name).checked).toBe(true);
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(blockProps.every((props) => props.source === source)).toBe(true);
    expect(codeEditor().state.doc.toString()).toBe(source);
  });

  it("shows the syntax errors of broken code, which still reaches the block view", () => {
    act(() => {
      root.render(
        themed(
          createElement(ModelEditor, {
            loadAsset,
            colourScheme: "dark",
            onChange: change(),
            source: "const = 1;\n",
          }),
        ),
      );
    });
    expect(container.querySelector('[data-testid="editor-status"]')?.textContent).toMatch(
      /^\d+ syntax errors?$/,
    );
    const last = blockProps.at(-1);
    expect(last?.source).toBe("const = 1;\n");
    expect(last?.diagnostics.length).toBeGreaterThan(0);
  });

  it("reports an edit made in the code view", () => {
    const onChange = change();
    act(() => {
      root.render(
        themed(
          createElement(ModelEditor, {
            loadAsset,
            colourScheme: "light",
            onChange,
            source: "a;\n",
            view: "code",
          }),
        ),
      );
    });
    act(() => {
      codeEditor().dispatch({ changes: { from: 0, insert: "b", to: 1 }, userEvent: "input.type" });
    });
    expect(onChange).toHaveBeenCalledWith("b;\n");
  });

  it("says when a language's parser does not load", async () => {
    // A loader whose files are missing.
    const failing: LoadAsset = async (path) =>
      new Uint8Array(await readFile(join(import.meta.dirname, "missing", path)));
    act(() => {
      root.render(
        themed(
          createElement(ModelEditor, {
            fileName: "broken.py",
            loadAsset: failing,
            onChange: change(),
            source: "x = 1\n",
          }),
        ),
      );
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="editor-status"]')?.textContent).toMatch(
        /^The Python parser did not load: ENOENT/u,
      );
    });
  });

  it("loads Python's parser for a .py file, then shows it as blocks and highlighted code", async () => {
    const onChange = change();
    act(() => {
      root.render(
        themed(
          createElement(ModelEditor, {
            loadAsset,
            colourScheme: "light",
            fileName: "life.py",
            onChange,
            source: LIFE_PYTHON,
          }),
        ),
      );
    });
    expect(container.querySelector("select")?.value).toBe("py");
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="editor-status"]')?.textContent).toBe(
        "No syntax errors",
      );
    });
    for (const name of ["Code", "Split", "Blocks"]) {
      act(() => {
        tab(name).click();
      });
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(blockProps.at(-1)?.language.id).toBe("py");
    expect(blockProps.every((props) => props.source === LIFE_PYTHON)).toBe(true);
    expect(codeEditor().state.doc.toString()).toBe(LIFE_PYTHON);
  });

  it(
    "shows why a palette was not checked, and checks again when the source changes",
    async () => {
      const outcomes: (Error | undefined)[] = [new Error("the worker stopped"), undefined];
      const service: PaletteService = {
        paletteFor: async () => {
          const failure = outcomes.shift();
          if (failure !== undefined) {
            return Promise.reject(failure);
          }

          return Promise.resolve({ diagnostics: [], entries: [] });
        },
      };
      const render = (source: string): void => {
        act(() => {
          root.render(
            themed(
              createElement(ModelEditor, {
                colourScheme: "light",
                fileName: "life.ts",
                loadAsset,
                onChange: change(),
                paletteServices: { ts: async () => Promise.resolve(service) },
                source,
              }),
            ),
          );
        });
      };
      const status = (): string | null | undefined =>
        container.querySelector('[data-testid="editor-status"]')?.textContent;
      render(LIFE);
      await vi.waitFor(
        () => {
          expect(status()).toContain("The type check did not run: the worker stopped");
        },
        { timeout: PALETTE_WAIT_MS },
      );
      render(`${LIFE}\n`);
      await vi.waitFor(
        () => {
          expect(status()).toBe("No syntax errors");
        },
        { timeout: PALETTE_WAIT_MS },
      );
    },
    PALETTE_TEST_MS,
  );

  it("shows nothing for a check a newer one replaced", async () => {
    const service: PaletteService = {
      paletteFor: async () => Promise.reject(new PaletteSupersededError()),
    };
    act(() => {
      root.render(
        themed(
          createElement(ModelEditor, {
            colourScheme: "light",
            fileName: "life.ts",
            loadAsset,
            onChange: change(),
            paletteServices: { ts: async () => Promise.resolve(service) },
            source: LIFE,
          }),
        ),
      );
    });
    await new Promise((resolve) => {
      setTimeout(resolve, PALETTE_RECHECK_MS);
    });

    expect(container.querySelector('[data-testid="editor-status"]')?.textContent).toBe(
      "No syntax errors",
    );
  });

  it.each([
    ["life.ts", "py", LIFE],
    ["life.py", "ts", LIFE_PYTHON],
  ])(
    "never hands the block view the names or problems found for another language after the language select changes, from %s to %s",
    { timeout: PALETTE_TEST_MS },
    async (fileName, next, source) => {
      const loadApiTypes = async (): Promise<ApiTypes> => Promise.resolve(API_TYPES);
      act(() => {
        root.render(
          themed(
            createElement(ModelEditor, {
              colourScheme: "light",
              fileName,
              loadApiTypes,
              loadAsset,
              onChange: change(),
              source,
            }),
          ),
        );
      });
      await vi.waitFor(
        () => {
          expect(blockProps.at(-1)?.entries.length).toBeGreaterThan(0);
        },
        { timeout: PALETTE_WAIT_MS },
      );
      const select = container.querySelector("select");
      if (select === null) {
        throw new Error("no language select");
      }
      act(() => {
        select.value = next;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await vi.waitFor(
        () => {
          expect(blockProps.at(-1)?.language.id).toBe(next);
        },
        { timeout: PALETTE_WAIT_MS },
      );
      // The palette is checked again in the language chosen once the source has settled; a check that throws fails the run as an unhandled rejection.
      await new Promise((resolve) => {
        setTimeout(resolve, PALETTE_RECHECK_MS);
      });
      // Every kind the block view was given must belong to the language it was given with, or the block definitions cannot colour it.
      for (const props of blockProps) {
        for (const entry of props.entries) {
          expect(() => props.language.categoryOf(entry.blockKind)).not.toThrow();
        }
      }
    },
  );

  it("draws in the colour scheme the app is drawn in when given none", () => {
    act(() => {
      root.render(
        themed(
          createElement(ModelEditor, {
            fileName: "model.ts",
            loadAsset,
            onChange: change(),
            source: "",
          }),
          "dark",
        ),
      );
    });
    expect(blockProps.at(-1)?.dark).toBe(true);
  });

  it("offers every registered language, the file's first", () => {
    act(() => {
      root.render(
        themed(
          createElement(ModelEditor, {
            loadAsset,
            onChange: change(),
            source: "",
            fileName: "model.ts",
          }),
        ),
      );
    });
    const select = container.querySelector("select");
    expect(select?.value).toBe("ts");
    expect([...(select?.options ?? [])].map((option) => option.textContent)).toEqual([
      "TypeScript",
      "Python",
    ]);
  });
});
