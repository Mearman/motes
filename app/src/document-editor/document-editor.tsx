import { Button, Group, SegmentedControl, useComputedColorScheme } from "@mantine/core";
import { useElementSize, useLocalStorage } from "@mantine/hooks";
import type { MotesDocument } from "@mearman/motes/document";
import { Fragment, useId, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { DocumentBlocksView } from "../blocks/document-blocks-view.tsx";
import { Splitter } from "../workbench/splitter.tsx";
import { editable, editBlocks, editCode, editorState, PANES } from "./controller.ts";
import type { EditorState, Pane } from "./controller.ts";
import { DocumentCodeView } from "./document-code-view.tsx";
import { documentEditor, paneBar, paneFrame, paneRow } from "./document-editor.css.ts";
import { PANE_MIN_PX, shownPanes, togglePane } from "./panes.ts";
import { useTypeProblems } from "./type-check.ts";

/** The name each view is shown by. */
const PANE_TITLES: Readonly<Record<Pane, string>> = {
  blocks: "Blocks",
  python: "Python",
  typescript: "TypeScript",
};

/** Where the views chosen and their widths are kept between visits. */
export const PANE_KEYS = { panes: "motes-layout-panes", sizes: "motes-layout-pane-sizes" } as const;

/** Every view chosen, the least recently turned on first, so the blocks are kept longest: what a first visit shows where it fits. */
const DEFAULT_CHOSEN = ["python", "typescript", "blocks"].join(",");

function isPane(value: string): value is Pane {
  return PANES.some((pane) => pane === value);
}

/**
 * The views chosen, read from storage: the stored names that are views, or every view when none is.
 * @param stored - The stored text, names joined by commas.
 * @returns The views.
 */
function chosenOf(stored: string): readonly Pane[] {
  const panes = [...new Set(stored.split(",").filter(isPane))];

  return panes.length > 0 ? panes : PANES;
}

/**
 * The share of the row each view takes, read from storage: a positive weight per view, one by default.
 * @param stored - The stored JSON.
 * @returns The weights.
 */
function weightsOf(stored: string): Readonly<Record<Pane, number>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    // Storage that does not hold JSON is a first visit's: every view takes an equal share.
    parsed = {};
  }
  const weight = (pane: Pane): number => {
    const value: unknown =
      typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, pane) : undefined;

    return typeof value === "number" && value > 0 ? value : 1;
  };

  return { blocks: weight("blocks"), python: weight("python"), typescript: weight("typescript") };
}

/** The props of the document editor. */
export interface DocumentEditorProps {
  /** The document the editor opens with; the editor holds it from then on. */
  readonly document: MotesDocument;
  /** Called with each new document an edit in any view makes. */
  readonly onDocument?: (document: MotesDocument) => void;
  /** What the Python view shows under its code, given the code: the run in Pyodide. */
  readonly pythonTools?: (text: string) => ReactNode;
  /** Places the control that picks the views, as the source panel puts it in its header's row; the editor draws it on a bar of its own without this. */
  readonly renderBar?: (control: ReactNode) => ReactNode;
}

/**
 * The editor of a block model: the document as blocks, TypeScript and Python, in any combination side by side. Each view is editable; an edit in one updates the document and the other two, and an edit refused (outside the dialect, or by the document's rules) is marked where it was made while the document and the other views, read only until it is fixed, stay as they were. The editor measures its own width: the views chosen that fit are shown, dropping the least recently chosen, and when only one fits a switcher picks it. The views chosen and their widths are kept between visits.
 * @param props - The document.
 * @returns The editor.
 */
export function DocumentEditor(props: DocumentEditorProps): ReactElement {
  const { onDocument, pythonTools, renderBar } = props;
  const [state, setState] = useState<EditorState>(() => editorState(props.document));
  const dark = useComputedColorScheme("light") === "dark";
  const { ref, width } = useElementSize();
  const ids = useId();
  const [storedPanes, setStoredPanes] = useLocalStorage({
    defaultValue: DEFAULT_CHOSEN,
    getInitialValueInEffect: false,
    key: PANE_KEYS.panes,
  });
  const [storedSizes, setStoredSizes] = useLocalStorage({
    defaultValue: "{}",
    getInitialValueInEffect: false,
    key: PANE_KEYS.sizes,
  });
  const chosen = chosenOf(storedPanes);
  const weights = weightsOf(storedSizes);
  const shown = shownPanes(chosen, width);
  const typeCheck = useTypeProblems(state.code.typescript.text, shown.includes("typescript"));
  const total = shown.reduce((sum, pane) => sum + weights[pane], 0);
  const update = (next: EditorState): void => {
    setState(next);
    if (next.document !== state.document) {
      onDocument?.(next.document);
    }
  };
  const choose = (next: readonly Pane[]): void => {
    setStoredPanes(next.join(","));
  };
  // Each view shown takes its least width, and the width left over is shared by the views' weights.
  const extra = Math.max(0, width - shown.reduce((sum, pane) => sum + PANE_MIN_PX[pane], 0));
  const widthOf = (pane: Pane): number =>
    total > 0 ? PANE_MIN_PX[pane] + (extra * weights[pane]) / total : PANE_MIN_PX[pane];
  const resize = (pane: Pane, neighbour: Pane, pixels: number): void => {
    if (extra <= 0) {
      return;
    }
    const pair = weights[pane] + weights[neighbour];
    const share = ((pixels - PANE_MIN_PX[pane]) / extra) * total;
    setStoredSizes(JSON.stringify({ ...weights, [neighbour]: pair - share, [pane]: share }));
  };
  const viewOf = (pane: Pane): ReactElement => {
    if (pane === "blocks") {
      return (
        <DocumentBlocksView
          dark={dark}
          diagnostics={state.blockFindings}
          document={state.document}
          onEdit={(edit) => {
            update(editBlocks(state, edit.result));
          }}
          visible
        />
      );
    }
    const code = state.code[pane];
    const view = (
      <DocumentCodeView
        dark={dark}
        diagnostics={code.diagnostics}
        language={pane}
        onEdit={(text) => {
          update(editCode(state, pane, text));
        }}
        readOnly={!editable(state, pane)}
        text={code.text}
        {...(pane === "typescript" ? { typeCheck } : {})}
      />
    );

    return pane === "python" && pythonTools !== undefined ? (
      <>
        {view}
        {pythonTools(code.text)}
      </>
    ) : (
      view
    );
  };

  const control =
    shown.length < chosen.length && shown.length === 1 ? (
      <SegmentedControl
        aria-label="View shown"
        data={chosen.map((pane) => ({ label: PANE_TITLES[pane], value: pane }))}
        onChange={(value) => {
          if (typeof value === "string" && isPane(value)) {
            choose([...chosen.filter((pane) => pane !== value), value]);
          }
        }}
        size="xs"
        value={shown[0] ?? chosen[0] ?? "blocks"}
      />
    ) : (
      <Group aria-label="Views" gap={4} role="group" wrap="nowrap">
        {PANES.map((pane) => (
          <Button
            aria-pressed={shown.includes(pane)}
            color="gray"
            key={pane}
            onClick={() => {
              // A view chosen but left out for want of width comes forward; a view shown is turned off.
              choose(
                shown.includes(pane)
                  ? togglePane(chosen, pane)
                  : [...chosen.filter((other) => other !== pane), pane],
              );
            }}
            size="compact-sm"
            variant={shown.includes(pane) ? "filled" : "default"}
          >
            {PANE_TITLES[pane]}
          </Button>
        ))}
      </Group>
    );

  return (
    <div aria-label="Model editor" className={documentEditor} role="region">
      {renderBar === undefined ? <div className={paneBar}>{control}</div> : renderBar(control)}
      <div className={paneRow} ref={ref}>
        {shown.map((pane, index) => {
          const next = shown[index + 1];

          return (
            <Fragment key={pane}>
              <section
                aria-label={PANE_TITLES[pane]}
                className={paneFrame}
                id={`${ids}-${pane}`}
                style={{ flexBasis: PANE_MIN_PX[pane], flexGrow: weights[pane] }}
              >
                {viewOf(pane)}
              </section>
              {next === undefined ? undefined : (
                <Splitter
                  controls={`${ids}-${pane}`}
                  direction={1}
                  label={`Width of the ${PANE_TITLES[pane]} view`}
                  onResize={(size) => {
                    resize(pane, next, size);
                  }}
                  orientation="vertical"
                  size={{
                    max: widthOf(pane) + widthOf(next) - PANE_MIN_PX[next],
                    min: PANE_MIN_PX[pane],
                    value: widthOf(pane),
                  }}
                />
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
