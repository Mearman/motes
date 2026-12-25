import { printPython } from "@mearman/motes/document";
import type { DocumentPath, MotesDocument } from "@mearman/motes/document";
import { useEffect, useMemo, useState } from "react";
import type { Pane } from "../document-editor/controller.ts";
import { usePaneChoice, useShownPanes } from "../document-editor/pane-choice.ts";
import { shownPanes } from "../document-editor/panes.ts";
import { firstLineOf } from "../document-editor/selection.ts";
import type { Probe } from "../runtime/traced-program.ts";
import { log } from "../workbench/output-log.ts";

/**
 * The view the source is read in: the blocks where they are shown, else the TypeScript, else the Python. While the source is off screen it is the view it would open on.
 * @returns The view.
 */
export function useReadingView(): Pane {
  const [chosen] = usePaneChoice();
  const shown = useShownPanes()?.shown ?? shownPanes(chosen, 0);

  return (["blocks", "typescript"] as const).find((pane) => shown.includes(pane)) ?? "python";
}

/** What the blocks say of the steps of one trace. */
interface BlockWords {
  readonly probes: readonly Probe[];
  readonly words: readonly (string | undefined)[];
}

/**
 * What a traced rule's steps are called: what the view the source is read in shows for each, so a reader of the blocks is not given TypeScript. A step that view shows nothing of, and every step until the blocks' words are read, is called what the TypeScript shows.
 * @param document - The document traced.
 * @param probes - What the trace's steps are, the same array for as long as they are the same trace's.
 * @returns The words of each.
 */
export function useStepWords(
  document: MotesDocument | undefined,
  probes: readonly Probe[],
): readonly string[] {
  const view = useReadingView();
  const [blocks, setBlocks] = useState<BlockWords>();
  useEffect(() => {
    if (view !== "blocks" || document === undefined || probes.length === 0) {
      return undefined;
    }
    let live = true;
    const paths: readonly DocumentPath[] = probes.map(({ path }) => path);
    // The blocks' library is loaded with the block editor, not with the inspector.
    import("../blocks/step-words.ts").then(
      ({ blockWords }) => {
        if (live) {
          setBlocks({ probes, words: blockWords(document, paths) });
        }
      },
      (error: unknown) => {
        log(
          "problem",
          `The trace's steps are shown as TypeScript, since the blocks did not load: ${error instanceof Error ? error.message : String(error)}`,
        );
      },
    );

    return () => {
      live = false;
    };
  }, [document, probes, view]);

  return useMemo(() => {
    let words: readonly (string | undefined)[] = [];
    if (view === "python" && document !== undefined) {
      const code = printPython(document);
      words = probes.map(({ path }) => firstLineOf(code, path));
    } else if (view === "blocks" && blocks?.probes === probes) {
      ({ words } = blocks);
    }

    return probes.map(({ text }, index) => words[index] ?? text);
  }, [blocks, document, probes, view]);
}
