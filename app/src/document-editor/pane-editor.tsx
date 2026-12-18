import { Button, Group, SegmentedControl, Tooltip } from "@mantine/core";
import IconArrowsVertical from "@tabler/icons-react/icons/IconArrowsVertical";
import { useElementSize, useLocalStorage } from "@mantine/hooks";
import { Fragment, useEffect, useId } from "react";
import type { ReactElement, ReactNode } from "react";
import { BLOCKS_PANE_MIN_PX } from "../workbench/sizes.ts";
import { Splitter } from "../workbench/splitter.tsx";
import { PANES } from "./controller.ts";
import type { Pane } from "./controller.ts";
import {
  documentEditor,
  paneBar,
  paneFrame,
  paneRow,
  viewToggle,
  viewToggles,
} from "./document-editor.css.ts";
import {
  fitsMultiplePanes,
  PANE_MIN_PX,
  paneLetters,
  panesOfLetters,
  pickPane,
  replacedByToggle,
  shownPanes,
  toggleShownPane,
  withoutBlocks,
} from "./panes.ts";
import { DEFAULT_CHOSEN, PANE_KEYS, publishShownPanes, usePaneChoice } from "./pane-choice.ts";

/** The name each view is shown by. */
const PANE_TITLES: Readonly<Record<Pane, string>> = {
  blocks: "Blocks",
  python: "Python",
  typescript: "TypeScript",
};

/** The size of the enlarge button's icon, in pixels. */
const ENLARGE_ICON = 14;

function isPane(value: string): value is Pane {
  return PANES.some((pane) => pane === value);
}

/**
 * The share of the row each view takes, read from storage: a weight per view that is not negative (zero holds a view at its least width), one by default.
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

    return typeof value === "number" && value >= 0 ? value : 1;
  };

  return { blocks: weight("blocks"), python: weight("python"), typescript: weight("typescript") };
}

/** The props of the pane editor. */
export interface PaneEditorProps {
  /** Draws one view, called for each view shown. */
  readonly renderPane: (pane: Pane) => ReactElement;
  /** Places the control that picks the views, as the source panel puts it in its header's row; the editor draws it on a bar of its own without this. */
  readonly renderBar?: (control: ReactNode) => ReactNode;
  /** Whether the blocks are a workspace that needs {@link BLOCKS_PANE_MIN_PX} of height: an editor shorter than that shows the code in their place and says so, with a button that calls `onEnlarge`. A program that has no blocks draws a notice in their place and needs no height. */
  readonly blocksNeedHeight?: boolean;
  /**
   * Gives the editor more height, called with the pixels it lacks for the blocks; the button that offers it is drawn only where the editor's place can grow.
   * @param lacking - How many pixels the views' area must grow by.
   */
  readonly onEnlarge?: (lacking: number) => void;
}

/**
 * The frame of a model's three views, blocks, TypeScript and Python, in any combination side by side: the control that picks them, their widths and which of them fit. The editor measures its own width: the views chosen that fit are shown, dropping the least recently chosen; when the editor is too narrow for two views side by side it shows a switcher across all three views in fixed order, and otherwise toggle buttons. The views chosen and their widths are kept between visits. What each view shows is the caller's.
 * @param props - How to draw a view and where to put the control.
 * @returns The editor.
 */
export function PaneEditor(props: PaneEditorProps): ReactElement {
  const { blocksNeedHeight = false, onEnlarge, renderBar, renderPane } = props;
  const { height, ref, width } = useElementSize();
  const ids = useId();
  const [chosen, choose] = usePaneChoice();
  const [storedSizes, setStoredSizes] = useLocalStorage({
    defaultValue: "{}",
    getInitialValueInEffect: false,
    key: PANE_KEYS.sizes,
  });
  const weights = weightsOf(storedSizes);
  const fitted = shownPanes(chosen, width);
  // An editor that has not been measured has no width, and the blocks are drawn until it has; a measured editor may have no height, in a panel dragged to its least.
  const short = blocksNeedHeight && width > 0 && height < BLOCKS_PANE_MIN_PX;
  const blocksHeld = short && fitted.includes("blocks");
  const shown = blocksHeld ? withoutBlocks(fitted, chosen) : fitted;
  // An editor whose blocks need height draws no view until it has been measured: the blocks drawn first would be taken down again at once where the height is short, and Blockly would have been started for nothing.
  const drawn = blocksNeedHeight && width === 0 ? [] : shown;
  const byDefault = shownPanes(DEFAULT_CHOSEN, width);
  const shownLetters = paneLetters(shown);
  const defaultLetters = paneLetters(byDefault);
  useEffect(() => {
    // Until the editor has a width it shows nothing it was asked to, so it names nothing.
    publishShownPanes(
      width > 0
        ? { byDefault: panesOfLetters(defaultLetters), shown: panesOfLetters(shownLetters) }
        : undefined,
    );
  }, [defaultLetters, shownLetters, width]);
  useEffect(
    () => () => {
      publishShownPanes(undefined);
    },
    [],
  );
  const total = shown.reduce((sum, pane) => sum + weights[pane], 0);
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
  const control = fitsMultiplePanes(width) ? (
    <Group aria-label="Views" className={viewToggles} gap={0} role="group" wrap="nowrap">
      {PANES.map((pane) => {
        const replaced = replacedByToggle(chosen, shown, pane, width);
        const note =
          replaced.length === 0
            ? ""
            : `Shows ${PANE_TITLES[pane]} in place of ${replaced.map((other) => PANE_TITLES[other]).join(" and ")}; widen the panel to show them side by side`;

        return (
          <Tooltip disabled={replaced.length === 0} key={pane} label={note}>
            <Button
              aria-pressed={shown.includes(pane)}
              className={viewToggle}
              onClick={() => {
                choose(toggleShownPane(chosen, shown, pane));
              }}
              size="compact-sm"
              variant="transparent"
            >
              {PANE_TITLES[pane]}
            </Button>
          </Tooltip>
        );
      })}
    </Group>
  ) : (
    <SegmentedControl
      aria-label="View shown"
      data={PANES.map((pane) => ({ label: PANE_TITLES[pane], value: pane }))}
      onChange={(value) => {
        if (typeof value === "string" && isPane(value)) {
          choose(pickPane(chosen, value));
        }
      }}
      size="xs"
      value={shown[0] ?? chosen[0] ?? "blocks"}
    />
  );

  const enlarge =
    blocksHeld && chosen.includes("blocks") && onEnlarge !== undefined ? (
      <Button
        leftSection={<IconArrowsVertical aria-hidden size={ENLARGE_ICON} />}
        onClick={() => {
          onEnlarge(BLOCKS_PANE_MIN_PX - height);
        }}
        size="compact-sm"
        variant="light"
      >
        Enlarge the panel for the blocks
      </Button>
    ) : undefined;
  const bar = (
    <>
      {control}
      {enlarge}
    </>
  );

  return (
    <div
      aria-label="Model editor"
      className={documentEditor}
      // Until the editor has been measured it offers a switcher whatever its width, and where the blocks need height it draws no view, so a check that picks views waits for this.
      data-measured={width > 0}
      role="region"
    >
      {renderBar === undefined ? <div className={paneBar}>{bar}</div> : renderBar(bar)}
      <div className={paneRow} ref={ref}>
        {drawn.map((pane, index) => {
          const next = drawn[index + 1];

          return (
            <Fragment key={pane}>
              <section
                aria-label={PANE_TITLES[pane]}
                className={paneFrame}
                id={`${ids}-${pane}`}
                style={{ flexBasis: PANE_MIN_PX[pane], flexGrow: weights[pane] }}
              >
                {renderPane(pane)}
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
