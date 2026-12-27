import { useComputedColorScheme, useMantineColorScheme } from "@mantine/core";
import type { MantineColorScheme } from "@mantine/core";
import { useMemo } from "react";
import { models } from "../catalogue.ts";
import { requestViews, usePaneChoice } from "../document-editor/pane-choice.ts";
import { viewsFor } from "../document-editor/panes.ts";
import type { ViewsAsked } from "../document-editor/panes.ts";
import type { Pane } from "../document-editor/controller.ts";
import { PRESETS } from "../experiments/presets.ts";
import { useMyModels } from "../my-models/my-models.ts";
import {
  experimentsHash,
  modelHash,
  myModelHash,
  myModelsHash,
  newModelHash,
  presetHash,
} from "../route.ts";
import { headlineOf } from "../runtime/printed.ts";
import { useMediaQuery } from "@mantine/hooks";
import { DOCK_PHRASES, PANEL_LABELS } from "./dock-labels.ts";
import { movePanel } from "./panel-focus.ts";
import { DOCKS, EVENTS_TAB, PANELS } from "./dock-layout.ts";
import { NARROW_QUERY, useLayout } from "./layout.tsx";
import { copyText } from "./copy-text.ts";
import { announce } from "./output-log.ts";
import { sendToRunner, useWorkbenchStatus } from "./status-store.ts";
import { askForSource } from "./trace-store.ts";

/** The groups commands are listed under in the palette and the shortcuts dialog. */
export type CommandGroup = "Go to" | "Run" | "View" | "Appearance" | "Experiments" | "Help";

/** Something the user can do from the command palette and, with a shortcut, from the keyboard. */
export interface Command {
  /** Unique among the commands. */
  readonly id: string;
  readonly group: CommandGroup;
  readonly label: string;
  readonly description?: string;
  /** Mantine's hotkey notation (`mod+K`, `shift+?`) for a shortcut the workbench handles. */
  readonly hotkey?: string;
  /** A key the viewer answers to itself, shown beside the command in the palette; the workbench binds none, and the shortcuts dialog lists it among the viewer's keys. */
  readonly keys?: string;
  /** Extra words the palette matches. */
  readonly keywords?: readonly string[];
  readonly run: () => void;
}

/** A key the viewer handles itself, listed with the commands so the shortcuts dialog shows every key. */
export interface ViewerKey {
  readonly keys: string;
  readonly label: string;
}

const PLAY_KEY = "Space";
const FORWARD_KEY = "ArrowRight";
const BACK_KEY = "ArrowLeft";

/** The keys the running model's viewer answers to anywhere on its page, outside fields. */
export const VIEWER_KEYS: readonly ViewerKey[] = [
  { keys: PLAY_KEY, label: "Play or pause" },
  { keys: FORWARD_KEY, label: "Step forward" },
  { keys: BACK_KEY, label: "Step back" },
  {
    keys: "ArrowRight",
    label:
      "Move the cursor to the next cell of a slice, or turn a 3D world, while the world has the focus",
  },
  {
    keys: "shift+ArrowRight",
    label:
      "Move the cursor ten cells over a slice, or the crosshair over a 3D world, while the world has the focus",
  },
  {
    keys: "Enter",
    label:
      "Read out what the cursor or the crosshair is on, or open the ring segment it is on, while the world has the focus",
  },
];

/** The keys the block editor answers to while its workspace has focus, which are Blockly's and the search plugin's own. */
export const BLOCK_EDITOR_KEYS: readonly ViewerKey[] = [
  { keys: "mod+Z", label: "Undo the last change to the blocks" },
  { keys: "mod+shift+Z", label: "Redo the change undone" },
  { keys: "mod+C", label: "Copy the selected block" },
  { keys: "mod+V", label: "Paste the copied block" },
  { keys: "mod+F", label: "Search the blocks" },
];

/** The keys every control of the workbench answers to, listed in the shortcuts dialog so the whole workbench can be worked from the keyboard. */
export const NAVIGATION_KEYS: readonly ViewerKey[] = [
  { keys: "Tab", label: "Move to the next control" },
  { keys: "shift+Tab", label: "Move to the previous control" },
  {
    keys: "ArrowRight",
    label: "Move a focused slider or separator, or the next tab of a focused tab list",
  },
  { keys: "Home", label: "Take a focused slider or separator to its least value" },
  { keys: "End", label: "Take a focused slider or separator to its greatest value" },
  {
    keys: "alt+shift+ArrowRight",
    label:
      "Move the focused panel tab to the dock the arrow points at (Left, Right, Down for the bottom, Up for the main area)",
  },
  { keys: "Escape", label: "Close the palette, a dialog, a menu or a drawer" },
];

/** The hotkeys of the workbench's own commands. */
export const HOTKEYS = {
  palette: "mod+K",
  scheme: "mod+shift+L",
  shortcuts: "shift+?",
  side: "mod+B",
  bottom: "mod+J",
  source: "mod+shift+E",
} as const;

/** A key that is one character other than a letter or a digit: a symbol, such as `?`, that layouts place differently. */
const SYMBOL_KEY = /^[^\p{L}\p{N}]$/u;

/**
 * The key combinations a hotkey is listened for under. A hotkey of Shift and a symbol, such as `shift+?`, names the symbol the user types: a layout gives some symbols with Shift and others without, and text typed by a script or an input method arrives without it, so it is also listened for without Shift. Every other hotkey is listened for as written.
 * @param hotkey - Mantine's notation, such as `mod+K` or `shift+?`.
 * @returns The combinations to bind it to, in Mantine's notation.
 */
export function hotkeyBindings(hotkey: string): readonly string[] {
  const parts = hotkey.split("+");
  const [modifier, key] = parts;

  return parts.length === 2 && modifier === "shift" && key !== undefined && SYMBOL_KEY.test(key)
    ? [hotkey, key]
    : [hotkey];
}

/**
 * Opens a page by its fragment.
 * @param hash - The fragment, with its leading `#`.
 */
export function go(hash: string): void {
  window.location.hash = hash;
}

/** Presses the viewer's play key, so playing from the palette uses the speed the viewer is set to. */
function pressViewerKey(key: string): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { key }));
}

/**
 * Plays or pauses the running model at the speed its viewer is set to, from anywhere on the page, as the space bar does.
 */
export function togglePlaying(): void {
  pressViewerKey(" ");
}

/** What the open page says of its address when a link is asked for: written whole, or the reason no link can hold the page's state. */
export type LinkReadiness =
  | {
      readonly ok: true;
      /** The address to copy where the page's own opens only in this browser, or undefined where the page's own is the link. */
      readonly link?: string;
    }
  | { readonly ok: false; readonly reason: string };

/** Brings the address up to date with the open page's state before it is copied, on a page whose state the address follows; undefined on a page whose address is always current. */
let pageLink: (() => Promise<LinkReadiness>) | undefined;

/**
 * Makes a page's own writer of its address the one every copy of the link waits on, so the button on the stage, the status bar's and the palette's copy the same state.
 * @param writer - Writes the page's state into the address and says whether it could.
 * @returns Removes the writer, unless another page's has replaced it.
 */
export function provideLink(writer: () => Promise<LinkReadiness>): () => void {
  pageLink = writer;

  return () => {
    if (pageLink === writer) {
      pageLink = undefined;
    }
  };
}

/**
 * Copies the address that holds the page's whole state, and says so; when the page's state cannot be held in a link, copies nothing and says why.
 */
export async function copyLink(): Promise<void> {
  const readiness: LinkReadiness = pageLink === undefined ? { ok: true } : await pageLink();
  if (!readiness.ok) {
    announce("problem", `No link was copied. ${readiness.reason}`);

    return;
  }
  await copyText("link", readiness.link ?? window.location.href);
}

/** The commands that lay out the source's views, by what they ask for. */
const SOURCE_VIEW_LABELS: Readonly<Record<ViewsAsked, string>> = {
  blocks: "Show the source as blocks",
  code: "Show the source as code",
  split: "Show the source as blocks and code side by side",
};

const SCHEME_LABELS: Readonly<Record<MantineColorScheme, string>> = {
  auto: "Follow the system's colour scheme",
  dark: "Use the dark colour scheme",
  light: "Use the light colour scheme",
};

/**
 * Lays out the source's views as a command of the palette asks, showing the source first when it is hidden. Views that cannot fit side by side where the source is docked are not shown that way, and the command says so.
 * @param asked - How the source is to be laid out.
 * @param chosen - The views chosen now.
 * @param reveal - Shows the source, or undefined when it is shown.
 */
function showSourceViews(
  asked: ViewsAsked,
  chosen: readonly Pane[],
  reveal: (() => void) | undefined,
): void {
  requestViews(viewsFor(asked, chosen), (outcome) => {
    if (outcome === "narrow") {
      announce(
        "problem",
        "There is no room here to show the blocks and the code side by side, so only the blocks are shown. Make the window wider, or close other panels, and ask again.",
      );
    }
  });
  reveal?.();
}

/**
 * Every command of the workbench, built from the page it shows: the run commands appear while a model is open.
 * @param openShortcuts - Opens the keyboard shortcuts dialog.
 * @returns The commands.
 */
export function useCommands(openShortcuts: () => void): readonly Command[] {
  const layout = useLayout();
  const { experiment, model, run } = useWorkbenchStatus();
  const { setColorScheme } = useMantineColorScheme();
  const computed = useComputedColorScheme("dark");
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const [chosenViews] = usePaneChoice();
  const mine = useMyModels();

  return useMemo(() => {
    const running = run !== undefined;
    const commands: Command[] = [
      {
        group: "Go to",
        id: "go-gallery",
        label: "Models",
        run: () => {
          go("#/");
        },
      },
      {
        group: "Go to",
        id: "go-experiments",
        label: "Experiments",
        run: () => {
          go(experimentsHash());
        },
      },
      {
        group: "Go to",
        id: "go-my-models",
        keywords: ["saved", "templates", "paste", "import"],
        label: "My models",
        run: () => {
          go(myModelsHash());
        },
      },
      {
        group: "Go to",
        id: "new-model",
        keywords: ["blank", "create", "blocks"],
        label: "New block model",
        run: () => {
          go(newModelHash());
        },
      },
      ...mine.flatMap((entry): readonly Command[] =>
        entry.kind === "unreadable"
          ? []
          : [
              {
                description: "In My models",
                group: "Go to",
                id: `go-my-model-${entry.id}`,
                label: headlineOf(entry.document).title,
                run: () => {
                  go(myModelHash(entry.id));
                },
              },
            ],
      ),
      ...models.map((entry): Command => ({
        description: entry.summary,
        group: "Go to",
        id: `go-model-${entry.id}`,
        keywords: [entry.id, entry.category],
        label: entry.title,
        run: () => {
          go(modelHash(entry.id));
        },
      })),
      ...PRESETS.map((preset): Command => ({
        description: preset.question,
        group: "Experiments",
        id: `go-preset-${preset.id}`,
        label: `Open the worked example: ${preset.title}`,
        run: () => {
          go(presetHash(preset.id));
        },
      })),
    ];
    if (model !== undefined && experiment !== undefined) {
      commands.push({
        group: "Experiments",
        id: "new-experiment",
        label: `Search ${model.title}'s parameters in a new experiment`,
        run: () => {
          go(experiment);
        },
      });
    }
    if (running) {
      commands.push(
        {
          group: "Run",
          id: "run-toggle",
          keys: PLAY_KEY,
          label: run.playing ? "Pause" : "Play",
          run: togglePlaying,
        },
        {
          group: "Run",
          id: "run-step",
          keys: FORWARD_KEY,
          label: "Step forward",
          run: () => {
            pressViewerKey(FORWARD_KEY);
          },
        },
        {
          group: "Run",
          id: "run-back",
          keys: BACK_KEY,
          label: "Step back",
          run: () => {
            sendToRunner({ type: "back" });
          },
        },
        {
          group: "Run",
          id: "run-reset",
          label: "Back to tick 0",
          run: () => {
            sendToRunner({ tick: 0, type: "seek" });
          },
        },
      );
    }
    if (model !== undefined) {
      commands.push(
        {
          group: "View",
          hotkey: HOTKEYS.source,
          id: "view-toggle-source",
          keywords: ["editor", "blocks", "code"],
          label: "Show or hide the source",
          run: () => {
            layout.toggle("source");
          },
        },
        ...(["blocks", "code", "split"] as const).map((asked): Command => ({
          group: "View",
          id: `editor-${asked}`,
          keywords: ["editor", "source", asked],
          label: SOURCE_VIEW_LABELS[asked],
          run: () => {
            showSourceViews(
              asked,
              chosenViews,
              narrow
                ? askForSource
                : layout.shown.has("source")
                  ? undefined
                  : () => {
                      layout.show("source");
                    },
            );
          },
        })),
        ...PANELS.map((panel): Command => ({
          group: "View",
          id: `show-${panel}`,
          keywords: ["panel", "dock", panel],
          label: `Show the ${PANEL_LABELS[panel].toLowerCase()}`,
          run: () => {
            layout.show(panel);
          },
        })),
        ...(narrow
          ? []
          : PANELS.flatMap((panel) =>
              DOCKS.filter((dock) => dock !== layout.placement[panel]).map((dock): Command => ({
                group: "View",
                id: `move-${panel}-${dock}`,
                keywords: ["dock", "panel", "layout", panel, dock],
                label: `Move ${PANEL_LABELS[panel]} to ${DOCK_PHRASES[dock]}`,
                run: () => {
                  movePanel(layout.place, panel, dock);
                },
              })),
            )),
      );
    }
    commands.push(
      {
        group: "Run",
        id: "copy-link",
        keywords: ["share", "address", "url"],
        label: "Copy a link to this page",
        run: () => {
          void copyLink();
        },
      },
      {
        group: "View",
        hotkey: HOTKEYS.side,
        id: "toggle-side",
        label: layout.side === undefined ? "Show the side panel" : "Hide the side panel",
        run: layout.toggleSidePanel,
      },
      {
        group: "View",
        hotkey: HOTKEYS.bottom,
        id: "toggle-bottom",
        keywords: ["output", "log", "plots", "events"],
        label: layout.bottomOpen ? "Hide the bottom panel" : "Show the bottom panel",
        run: layout.toggleBottom,
      },
      {
        group: "View",
        id: "bottom-events",
        keywords: ["output", "log"],
        label: "Show the events",
        run: () => {
          layout.showTab("bottom", EVENTS_TAB);
        },
      },
      { group: "View", id: "reset-layout", label: "Reset the layout", run: layout.reset },
      {
        group: "Appearance",
        hotkey: HOTKEYS.scheme,
        id: "scheme-toggle",
        keywords: ["theme", "dark", "light"],
        label:
          computed === "dark"
            ? "Switch to the light colour scheme"
            : "Switch to the dark colour scheme",
        run: () => {
          setColorScheme(computed === "dark" ? "light" : "dark");
        },
      },
      ...(["auto", "light", "dark"] as const).map((scheme): Command => ({
        group: "Appearance",
        id: `scheme-${scheme}`,
        keywords: ["theme"],
        label: SCHEME_LABELS[scheme],
        run: () => {
          setColorScheme(scheme);
        },
      })),
      {
        group: "Help",
        hotkey: HOTKEYS.shortcuts,
        id: "shortcuts",
        keywords: ["keys", "keyboard", "help"],
        label: "Show the keyboard shortcuts",
        run: openShortcuts,
      },
    );

    return commands;
  }, [
    chosenViews,
    computed,
    experiment,
    layout,
    mine,
    model,
    narrow,
    openShortcuts,
    run,
    setColorScheme,
  ]);
}
