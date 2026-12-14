import { PaletteSupersededError } from "@mearman/motes/blocks";
import type { SourceDiagnostic } from "@mearman/motes/blocks";
import { useEffect, useState } from "react";
import { loadWorkerPalette } from "../editor/palette-worker.ts";

/** What the type check found: whether one has ended, and the problems it found. */
export interface TypeCheck {
  readonly checked: boolean;
  readonly problems: readonly SourceDiagnostic[];
}

/** The editor the type check runs for: a newer check of the same editor supersedes an older one. */
const OWNER = "document-typescript";
/** The path the program is checked at, beside the engine package the language service installs under `/node_modules`. */
const FILE_NAME = "/model.ts";
/** How long the text must be still before it is checked, in milliseconds, so typing does not check every key. */
const SETTLE_MS = 500;

/**
 * The type problems of a TypeScript program, found by the language service in the palette's worker once the text has been still for a moment: the problems of types only, since the dialect's parser reports the text it cannot read. A check that fails is reported as one problem at the start, saying why.
 * @param text - The program.
 * @param enabled - Whether the view showing it is shown, so a hidden view starts no worker.
 * @returns The problems, and whether a check has ended since the view was made.
 */
export function useTypeProblems(text: string, enabled: boolean): TypeCheck {
  const [check, setCheck] = useState<TypeCheck>({ checked: false, problems: [] });
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const palette = await (
            await loadWorkerPalette(OWNER)
          ).paletteFor(text, {
            fileName: FILE_NAME,
          });
          if (live) {
            setCheck({
              checked: true,
              problems: palette.diagnostics.filter((diagnostic) => !diagnostic.syntactic),
            });
          }
        } catch (error: unknown) {
          // A newer text of this view replaced this one while it was being checked; its own check follows.
          if (error instanceof PaletteSupersededError || !live) {
            return;
          }
          setCheck({
            checked: true,
            problems: [
              {
                length: 0,
                message: `The type check failed: ${error instanceof Error ? error.message : String(error)}`,
                severity: "warning",
                start: 0,
                syntactic: false,
              },
            ],
          });
        }
      })();
    }, SETTLE_MS);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [enabled, text]);

  return check;
}
