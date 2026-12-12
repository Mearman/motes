import { useComputedColorScheme, useMantineColorScheme } from "@mantine/core";
import type { MantineColorScheme } from "@mantine/core";
import { useMemo } from "react";
import { models } from "../catalogue.ts";
import { PRESETS } from "../experiments/presets.ts";
import { experimentsHash, modelHash, newExperimentHash, presetHash } from "../route.ts";
import { useLayout } from "./layout.tsx";
import type { BottomTab, EditorViewName, ModelTab, ModelView, SourceDock } from "./layout.tsx";
import { announce } from "./output-log.ts";
import { sendToRunner, useWorkbenchStatus } from "./status-store.ts";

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
  /** Extra words the palette matches. */
  readonly keywords?: readonly string[];
  readonly run: () => void;
}

/** A key the viewer handles itself, listed with the commands so the shortcuts dialog shows every key. */
export interface ViewerKey {
  readonly keys: string;
  readonly label: string;
}

/** The keys the running model's viewer answers to anywhere on its page, outside fields. */
export const VIEWER_KEYS: readonly ViewerKey[] = [
  { keys: "Space", label: "Play or pause" },
  { keys: "ArrowRight", label: "Step forward" },
  { keys: "ArrowLeft", label: "Step back" },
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

/**
 * Copies the address, which always holds the page's whole state, and says so.
 */
export async function copyLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(window.location.href);
    announce("success", "Link copied to the clipboard.");
  } catch (error) {
    announce(
      "problem",
      `The link could not be copied: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const VIEW_LABELS: Readonly<Record<ModelView, string>> = {
  source: "Show only the source",
  split: "Show the model and its source side by side",
  stage: "Show only the running model",
};

const EDITOR_VIEW_LABELS: Readonly<Record<EditorViewName, string>> = {
  blocks: "Show the source as blocks",
  code: "Show the source as code",
  split: "Show the source as blocks and code side by side",
};

const DOCK_LABELS: Readonly<Record<SourceDock, string>> = {
  bottom: "Dock the source in the bottom panel",
  main: "Dock the source in the main area, as a tab beside the world",
  right: "Dock the source on the right of the world",
};

const MODEL_TAB_LABELS: Readonly<Record<ModelTab, string>> = {
  inspector: "Show the inspector",
  layers: "Show the layers",
  parameters: "Show the parameters",
};

const BOTTOM_TAB_LABELS: Readonly<Record<BottomTab, string>> = {
  events: "Show the events",
  plots: "Show the plots",
  source: "Show the source in the bottom panel",
  table: "Show the run table",
};

const SCHEME_LABELS: Readonly<Record<MantineColorScheme, string>> = {
  auto: "Follow the system's colour scheme",
  dark: "Use the dark colour scheme",
  light: "Use the light colour scheme",
};

/**
 * Every command of the workbench, built from the page it shows: the run commands appear while a model is open.
 * @param openShortcuts - Opens the keyboard shortcuts dialog.
 * @returns The commands.
 */
export function useCommands(openShortcuts: () => void): readonly Command[] {
  const layout = useLayout();
  const { model, run } = useWorkbenchStatus();
  const { setColorScheme } = useMantineColorScheme();
  const computed = useComputedColorScheme("dark");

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
    if (model !== undefined) {
      commands.push({
        group: "Experiments",
        id: "new-experiment",
        label: `Search ${model.title}'s parameters in a new experiment`,
        run: () => {
          go(newExperimentHash(model.id));
        },
      });
    }
    if (running) {
      commands.push(
        {
          group: "Run",
          id: "run-toggle",
          label: run.playing ? "Pause" : "Play",
          run: togglePlaying,
        },
        {
          group: "Run",
          id: "run-step",
          label: "Step forward",
          run: () => {
            sendToRunner({ type: "step" });
          },
        },
        {
          group: "Run",
          id: "run-back",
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
        ...(["stage", "split", "source"] as const).map((view): Command => ({
          group: "View",
          id: `view-${view}`,
          keywords: ["layout", "world", "stage"],
          label: VIEW_LABELS[view],
          run: () => {
            layout.setModelView(view);
          },
        })),
        {
          group: "View",
          hotkey: HOTKEYS.source,
          id: "view-toggle-source",
          keywords: ["editor", "blocks", "code"],
          label: "Show or hide the source",
          run: layout.toggleSource,
        },
        ...(["blocks", "code", "split"] as const).map((view): Command => ({
          group: "View",
          id: `editor-${view}`,
          keywords: ["editor", "source", view],
          label: EDITOR_VIEW_LABELS[view],
          run: () => {
            layout.setEditorView(view);
          },
        })),
        ...(["right", "bottom", "main"] as const).map((dock): Command => ({
          group: "View",
          id: `dock-${dock}`,
          keywords: ["dock", "source", "editor", "move"],
          label: DOCK_LABELS[dock],
          run: () => {
            layout.setSourceDock(dock);
          },
        })),
        ...(["parameters", "layers", "inspector"] as const).map((tab): Command => ({
          group: "View",
          id: `model-${tab}`,
          keywords: ["side", "panel", tab],
          label: MODEL_TAB_LABELS[tab],
          run: () => {
            layout.showModelTab(tab);
          },
        })),
        ...(["plots", "table"] as const).map((tab): Command => ({
          group: "View",
          id: `bottom-${tab}`,
          keywords: ["bottom", "panel", "metrics"],
          label: BOTTOM_TAB_LABELS[tab],
          run: () => {
            layout.showBottomTab(tab);
          },
        })),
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
        label: BOTTOM_TAB_LABELS.events,
        run: () => {
          layout.showBottomTab("events");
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
  }, [computed, layout, model, openShortcuts, run, setColorScheme]);
}
