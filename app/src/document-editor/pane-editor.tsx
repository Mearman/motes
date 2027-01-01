import {
  Button,
  Group,
  Popover,
  SegmentedControl,
  Stack,
  Text,
  Tooltip,
  VisuallyHidden,
} from "@mantine/core";
import IconArrowsVertical from "@tabler/icons-react/icons/IconArrowsVertical";
import IconLayoutColumns from "@tabler/icons-react/icons/IconLayoutColumns";
import { useElementSize, useLocalStorage, useMediaQuery } from "@mantine/hooks";
import { Fragment, useContext, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { NARROW_QUERY } from "../workbench/layout.tsx";
import { BLOCKS_PANE_MIN_PX } from "../workbench/sizes.ts";
import { Splitter } from "../workbench/splitter.tsx";
import { PANES } from "./controller.ts";
import type { Pane } from "./controller.ts";
import {
  documentEditor,
  paneBar,
  paneFrame,
  paneRow,
  paneRowForBlocks,
  splitButton,
  viewToggle,
  viewToggles,
} from "./document-editor.css.ts";
import {
  changeFor,
  fitsMultiplePanes,
  PANE_MIN_PX,
  paneLetters,
  panesOfLetters,
  pickPane,
  roomFor,
  shownPanes,
  toggleShownPane,
  turningOn,
  viewsFor,
  withoutBlocks,
} from "./panes.ts";
import type { RoomFor } from "./panes.ts";
import { GrowContext } from "./grow.ts";
import { PANE_TITLES } from "./pane-note.ts";
import {
  DEFAULT_CHOSEN,
  PANE_KEYS,
  publishShowViews,
  publishShownPanes,
  runPendingViews,
  usePaneChoice,
} from "./pane-choice.ts";
import type { ViewsOutcome } from "./pane-choice.ts";

/** The size of the icons of the bar's buttons, in pixels. */
const BUTTON_ICON = 14;
/** What a press of the button that shows the blocks beside the code does: splits the editor, takes a split it made back, or leaves one view of an editor split otherwise. Where no change to the page gives the editor room for both it says why, and what would: a wider window, and closing panels only where that alone gives the room. */
const SPLIT = {
  does: "Show the blocks and the code side by side",
  narrow: "There is no room here for the blocks and the code side by side. Make the window wider.",
  narrowWithPanels:
    "There is no room here for the blocks and the code side by side. Make the window wider, or close the other panels.",
  one: "Show one view again",
  undoes: "Show one view again, with the page laid out as it was before the split",
} as const;
/** The widest the choice asked when a view turned on does not fit is drawn, in pixels, so its sentence wraps rather than running across the window. */
const CHOICE_WIDTH_PX = 320;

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

/** What a press of Split changed, to take back at the next one. */
interface SplitMade {
  /** The views chosen before it. */
  readonly chosen: readonly Pane[];
  /** Takes back what it changed of the page around the editor; undefined where the editor's place is of a fixed width. */
  readonly undo: (() => void) | undefined;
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
  /** Whether an editor that opens too short for the blocks is enlarged for them at once, as one opened to be built in blocks is, instead of offering it. */
  readonly opensForBlocks?: boolean;
}

/**
 * The frame of a model's three views, blocks, TypeScript and Python, in any combination side by side: the control that picks them, their widths and which of them fit. The editor measures its own width: the views chosen that fit are shown, dropping the least recently chosen, and a button beside the control shows the blocks beside the code, making the room for both where the editor's place can give it; when the editor is too narrow for two views side by side it shows a switcher across all three views in fixed order, and otherwise toggle buttons. The views chosen and their widths are kept between visits. What each view shows is the caller's.
 * @param props - How to draw a view and where to put the control.
 * @returns The editor.
 */
export function PaneEditor(props: PaneEditorProps): ReactElement {
  const {
    blocksNeedHeight = false,
    onEnlarge,
    opensForBlocks = false,
    renderBar,
    renderPane,
  } = props;
  const { height, ref, width } = useElementSize();
  const ids = useId();
  const [chosen, choose] = usePaneChoice();
  const [storedSizes, setStoredSizes] = useLocalStorage({
    defaultValue: "{}",
    getInitialValueInEffect: false,
    key: PANE_KEYS.sizes,
  });
  const weights = weightsOf(storedSizes);
  const grow = useContext(GrowContext);
  // The view turned on whose choice is asked, since it does not fit beside the views shown.
  const [asking, setAsking] = useState<Pane>();
  // The width the editor was widened to for a view turned on, from the width it had: until it is measured at another width the views are fitted to the new one, so the views shown do not make way for the one turned on for a frame and come back.
  const [grown, setGrown] = useState<{ readonly from: number; readonly to: number }>();
  // What the press of Split that the editor is split by changed.
  const [split, setSplit] = useState<SplitMade>();
  // Once it is, the widening is over: a place made as narrow as it was before is fitted as narrow. An editor moved to another part of the page has no width while it is there and not yet drawn.
  if (grown !== undefined && width > 0 && width !== grown.from) {
    setGrown(undefined);
  }
  const fitWidth = grown !== undefined && (width === 0 || width === grown.from) ? grown.to : width;
  const fitted = shownPanes(chosen, fitWidth);
  // An editor that has not been measured has no width, and the blocks are drawn until it has; a measured editor may have no height, in a panel dragged to its least.
  const short = blocksNeedHeight && width > 0 && height < BLOCKS_PANE_MIN_PX;
  const blocksHeld = short && fitted.includes("blocks");
  const shown = blocksHeld ? withoutBlocks(fitted, chosen) : fitted;
  // Only as the editor opens: a panel the user makes short later offers the button.
  const opened = useRef(false);
  const enlargeForBlocks = useEffectEvent(() => {
    if (opensForBlocks && !opened.current && blocksHeld) {
      onEnlarge?.(BLOCKS_PANE_MIN_PX - height);
    }
    opened.current = true;
  });
  useEffect(() => {
    if (width > 0) {
      enlargeForBlocks();
    }
  }, [width]);
  // An editor whose blocks need height draws no view until it has been measured: the blocks drawn first would be taken down again at once where the height is short, and Blockly would have been started for nothing.
  const drawn = blocksNeedHeight && width === 0 ? [] : shown;
  const byDefault = shownPanes(DEFAULT_CHOSEN, fitWidth);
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
  const names = (panes: readonly Pane[]): string => {
    const titles = panes.map((pane) => PANE_TITLES[pane]);
    const last = titles.pop();

    return titles.length === 0 ? String(last) : `${titles.join(", ")} and ${String(last)}`;
  };
  const widenFor = (pane: Pane, pixels: number): void => {
    setGrown({ from: width, to: width + pixels });
    choose(toggleShownPane(chosen, shown, pane));
  };
  // Shows the views a command of the palette asks for, side by side where the editor's place can be made wide enough (widened, or by the first change to the page that reaches) and as many of them as fit where it cannot, which it says. Blocks asked for in a panel too short for them get the height they need.
  const showViews = (wanted: readonly Pane[]): ViewsOutcome => {
    // An editor in a source that is hidden is mounted but has no size to say what fits, so the request waits for it to be shown.
    if (width === 0) {
      return "unmeasured";
    }
    const room = roomFor(wanted, width, grow);
    setAsking(undefined);
    if (room.kind === "widen") {
      grow?.widen(room.pixels);
      setGrown({ from: width, to: width + room.pixels });
    } else if (room.kind === "make") {
      room.change.make(room.pixels);
      setGrown({ from: width, to: width + room.pixels });
    }
    if (short && wanted.includes("blocks")) {
      onEnlarge?.(BLOCKS_PANE_MIN_PX - height);
    }
    choose(wanted);

    return room.kind === "narrow" ? "narrow" : "shown";
  };
  const latestShowViews = useRef(showViews);
  useEffect(() => {
    latestShowViews.current = showViews;
  });
  useEffect(() => {
    publishShowViews((wanted) => latestShowViews.current(wanted));

    return () => {
      publishShowViews(undefined);
    };
  }, []);
  useEffect(() => {
    // A command that revealed the source waits for the editor to be drawn and for the room its place can give to be measured.
    if (width > 0 && grow?.measured !== false) {
      runPendingViews();
    }
  }, [width, grow?.measured]);
  const toggle = (pane: Pane): void => {
    if (shown.includes(pane)) {
      // The split is changed by hand, so there is no press of Split left to take back.
      setSplit(undefined);
      choose(toggleShownPane(chosen, shown, pane));

      return;
    }
    const outcome = turningOn({ chosen, room: grow?.room ?? 0, shown, width }, pane);
    switch (outcome.kind) {
      case "fits":
        choose(toggleShownPane(chosen, shown, pane));
        break;
      case "widen":
        grow?.widen(outcome.pixels);
        widenFor(pane, outcome.pixels);
        break;
      case "choose":
        setAsking(pane);
        break;
      default:
        throw new Error(`Unknown outcome ${JSON.stringify(outcome satisfies never)}`);
    }
  };
  const choice = (pane: Pane): ReactNode => {
    const outcome = turningOn({ chosen, room: grow?.room ?? 0, shown, width }, pane);
    if (outcome.kind !== "choose") {
      return undefined;
    }
    const change = changeFor(grow, outcome.lacking);

    return (
      <Stack gap="xs" maw={CHOICE_WIDTH_PX}>
        <Text fw={600} id={`${ids}-show-${pane}`} size="sm">
          Show {PANE_TITLES[pane]}
        </Text>
        <Text size="sm">The panel is too narrow for {names([...shown, pane])} side by side.</Text>
        {change === undefined ? undefined : (
          <Button
            onClick={() => {
              setAsking(undefined);
              change.make(outcome.lacking);
              widenFor(pane, outcome.lacking);
            }}
            size="compact-sm"
          >
            {change.label} to make room
          </Button>
        )}
        <Button
          color="gray"
          onClick={() => {
            setAsking(undefined);
            choose(toggleShownPane(chosen, shown, pane));
          }}
          size="compact-sm"
          variant="default"
        >
          Show {PANE_TITLES[pane]} in place of {names(outcome.replaced)}
        </Button>
        <Button
          color="gray"
          onClick={() => {
            setAsking(undefined);
          }}
          size="compact-sm"
          variant="subtle"
        >
          Cancel
        </Button>
      </Stack>
    );
  };
  const control = fitsMultiplePanes(width) ? (
    <Group aria-label="Views" className={viewToggles} gap={0} role="group" wrap="nowrap">
      {PANES.map((pane) => (
        <Popover
          key={pane}
          onChange={(open) => {
            if (!open) {
              setAsking(undefined);
            }
          }}
          opened={asking === pane}
          position="bottom-end"
          // The choice answers the click on its toggle, so it is there at once rather than fading in.
          transitionProps={{ duration: 0 }}
          returnFocus
          shadow="md"
          trapFocus
          withinPortal
        >
          <Popover.Target>
            <Button
              aria-pressed={shown.includes(pane)}
              className={viewToggle}
              onClick={() => {
                toggle(pane);
              }}
              size="compact-sm"
              variant="transparent"
            >
              {PANE_TITLES[pane]}
            </Button>
          </Popover.Target>
          {/* The dialog is named by its own title, not by the toggle it opens from, whose name is the view's alone. */}
          <Popover.Dropdown aria-labelledby={`${ids}-show-${pane}`}>
            {asking === pane ? choice(pane) : undefined}
          </Popover.Dropdown>
        </Popover>
      ))}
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

  // A phone shows one view at a time whatever its width, so there is nothing to split.
  const phone = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const isSplit = shown.includes("blocks") && shown.length > 1;
  const splitViews = viewsFor("split", chosen);
  // Until the editor and its place are measured there is no saying what fits, so the button does not say it is unavailable.
  const measured = width > 0 && grow?.measured !== false;
  const splitRoom: RoomFor =
    isSplit || !measured ? { kind: "fits" } : roomFor(splitViews, width, grow);
  const splitFits = splitRoom.kind !== "narrow";
  // What a press does to the rest of the page, or why there is nothing to press for.
  let splitNote: string | undefined;
  if (isSplit) {
    splitNote = split === undefined ? SPLIT.one : SPLIT.undoes;
  } else if (splitRoom.kind === "narrow") {
    const needed = splitViews.reduce((sum, pane) => sum + PANE_MIN_PX[pane], 0);
    splitNote = (grow?.widest ?? 0) >= needed ? SPLIT.narrowWithPanels : SPLIT.narrow;
  } else if (splitRoom.kind === "make") {
    splitNote = `${SPLIT.does}, ${splitRoom.change.effect}`;
  }
  const pressSplit = (): void => {
    if (isSplit) {
      setSplit(undefined);
      setGrown(undefined);
      split?.undo?.();
      // Back to the views before the split, or, in an editor split otherwise, to one: of those shown, the one chosen most recently.
      choose(split?.chosen ?? chosen.filter((pane) => shown.includes(pane)).slice(-1));
    } else if (splitFits) {
      const change = (): void => {
        showViews(splitViews);
      };
      const undo = grow?.undoable(change);
      if (undo === undefined) {
        change();
      }
      setSplit({ chosen, undo });
    }
  };
  const splitControl = phone ? undefined : (
    <Tooltip label={splitNote ?? SPLIT.does}>
      <Button
        aria-disabled={!splitFits}
        aria-pressed={isSplit}
        className={splitButton}
        leftSection={<IconLayoutColumns aria-hidden size={BUTTON_ICON} />}
        onClick={pressSplit}
        size="compact-sm"
        {...(splitNote === undefined ? {} : { "aria-describedby": `${ids}-split-note` })}
        {...(splitFits ? {} : { "data-disabled": true })}
        variant={isSplit ? "light" : "default"}
      >
        Split
      </Button>
    </Tooltip>
  );
  // A view chosen and not shown is always said, with the button that makes room where the editor's place can grow.
  let enlarge: ReactNode;
  if (blocksHeld && chosen.includes("blocks") && onEnlarge === undefined) {
    enlarge = (
      <Text c="dimmed" role="status" size="xs">
        The blocks need a taller window.
      </Text>
    );
  } else if (blocksHeld && chosen.includes("blocks") && onEnlarge !== undefined) {
    enlarge = (
      <Button
        leftSection={<IconArrowsVertical aria-hidden size={BUTTON_ICON} />}
        onClick={() => {
          onEnlarge(BLOCKS_PANE_MIN_PX - height);
        }}
        size="compact-sm"
        variant="light"
      >
        Enlarge the panel for the blocks
      </Button>
    );
  }
  const bar = (
    <>
      {control}
      {splitControl}
      {splitControl === undefined || splitNote === undefined ? undefined : (
        <VisuallyHidden id={`${ids}-split-note`}>{splitNote}</VisuallyHidden>
      )}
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
      <div className={blocksNeedHeight ? `${paneRow} ${paneRowForBlocks}` : paneRow} ref={ref}>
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
