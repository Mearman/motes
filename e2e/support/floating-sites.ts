import type { ExpectedTooltip } from "./floating.ts";

/** A tooltip of the app: what it says, and the source file that draws it, relative to `app/src`. */
interface TooltipSite extends ExpectedTooltip {
  readonly file: string;
}

/** Every tooltip the app draws, one entry for each `<Tooltip` of its source; `app/test/floating-sites.unit.test.ts` fails when a file draws one that is not here. */
export const TOOLTIPS = {
  activity: { file: "workbench/workbench.tsx", says: /^Experiments/u },
  bottomPanel: { file: "workbench/status-bar.tsx", says: /^(?:Hide|Show) the bottom panel$/u },
  cameraReset: { file: "components/world-view/world-view.tsx", says: /^Reset camera/u },
  checkInPython: { file: "components/python-run-form.tsx", says: /^Check in Python: /u },
  choiceReset: {
    file: "components/parameter-panel.tsx",
    says: /^Reset neighbourhood to default$/u,
  },
  clearEvents: { file: "workbench/bottom-panel.tsx", says: /^Clear the events$/u },
  colourScheme: { file: "workbench/status-bar.tsx", says: /^Use the dark colour scheme$/u },
  copyEvents: { file: "workbench/bottom-panel.tsx", says: /^Copy events$/u },
  copyLink: { file: "components/stage.tsx", says: /^Copy a link that reopens this world/u },
  digest: { file: "components/stage.tsx", on: /^Copy digest$/u, says: /^Copy digest$/u },
  exportTable: { file: "components/model-panels.tsx", says: /^Export CSV$/u },
  fourthAxis: {
    file: "components/world-view/world-controls.tsx",
    says: /^(?:Pause|Play through) the fourth axis$/u,
  },
  hideDock: { file: "workbench/dock-tabs.tsx", says: /^Hide the bottom panel$/u },
  hideSide: { file: "workbench/workbench.tsx", says: /^Hide the side panel/u },
  inspectorDigest: {
    file: "components/model-panels.tsx",
    on: /^Copy digest from the inspector$/u,
    says: /^Copy digest$/u,
  },
  movePanel: { file: "workbench/dock-tabs.tsx", says: /^Move Source$/u },
  numberReset: { file: "components/parameter-panel.tsx", says: /^Reset size to default$/u },
  offline: {
    file: "offline/offline-status.tsx",
    says: /work offline|Offline use|Saving for offline/u,
  },
  offlineAction: { file: "offline/offline-status.tsx", says: /^Save Python for offline use$/u },
  pageLink: { file: "workbench/status-bar.tsx", says: /^Copy a link to this page$/u },
  palette: { file: "workbench/workbench.tsx", says: /^Search commands and models/u },
  randomSeed: { file: "components/stage.tsx", says: /^Pick a random seed$/u },
  segmentsReset: { file: "components/parameter-panel.tsx", says: /^Reset mood to default$/u },
  shortcuts: { file: "workbench/workbench.tsx", says: /^Keyboard shortcuts/u },
  source: { file: "workbench/workbench.tsx", says: /^Open a model to see its source$/u },
  split: {
    file: "document-editor/pane-editor.tsx",
    says: /^(?:Show (?:the blocks and the code side by side|one view again)|There is no room here)/u,
  },
  stepBack: { file: "components/stage.tsx", says: /^Back one tick/u },
  stepOn: { file: "components/stage.tsx", says: /^Step forward one tick/u },
  toStart: { file: "components/stage.tsx", says: /^Back to tick 0$/u },
  toolbox: { file: "blocks/document-blocks-view.tsx", says: /^Block categories$/u },
  tools: { file: "blocks/document-blocks-view.tsx", says: /^Centre the blocks$/u },
  zoomIn: { file: "components/world-view/world-view.tsx", says: /^Zoom in/u },
  zoomOut: { file: "components/world-view/world-view.tsx", says: /^Zoom out/u },
} as const satisfies Record<string, TooltipSite>;

/** The name of a tooltip. */
export type TooltipName = keyof typeof TOOLTIPS;

/** The states of the app the tooltips are read in, and the tooltips each must show; together they show every one. */
export const TOOLTIP_STATES = {
  "a box's world": ["cameraReset", "zoomIn", "zoomOut"],
  "a choice changed": ["choiceReset"],
  "a hypercube's world": ["fourthAxis"],
  "a model's docked source": ["hideDock", "movePanel", "split"],
  "a model's world": ["copyLink", "digest", "randomSeed", "stepBack", "stepOn", "toStart"],
  "a parameter changed": ["numberReset"],
  "a short choice changed": ["segmentsReset"],
  "data saver": ["offline", "offlineAction"],
  "the blocks": ["toolbox", "tools"],
  "the events": ["clearEvents", "copyEvents"],
  "the gallery": ["bottomPanel", "colourScheme", "offline", "pageLink", "palette", "shortcuts"],
  "the inspector": ["inspectorDigest"],
  "the Python": ["checkInPython"],
  "the side panel": ["activity", "hideSide", "source"],
  "the table of a run": ["exportTable"],
} as const satisfies Record<string, readonly TooltipName[]>;

/** The name of a state the tooltips are read in. */
export type TooltipState = keyof typeof TOOLTIP_STATES;

/** Where the app's source opens a popup: the component, or the call, and the file, relative to `app/src`. */
interface PopupSite {
  readonly file: string;
  readonly opens: string;
}

/** Who opens a popup, which decides what it is held to: the user, who then works in it (`asked`); the pointer resting on something, which holds no control (`hover`); or the app itself or the mere focus, which may cover no control the user has not finished with (`unasked`). */
type Opening = "asked" | "hover" | "unasked";

/** The items of a list or a menu that the arrow keys move through, by selectors. */
export interface ItemsOf {
  /** Every item. */
  readonly each: string;
  /** What only the item the keys are on matches. */
  readonly current: string;
}

/** A popup of the app. */
export interface Popup {
  /** Its items, for a list or a menu. */
  readonly items?: ItemsOf;
  readonly opening: Opening;
  /** Where the app's source opens it; none for one a library opens. */
  readonly site?: PopupSite;
  /** What it is on the page. */
  readonly selector: string;
  /** The windows it can open in, by name. */
  readonly windows: readonly ("desktop" | "laptop" | "phone" | "wide")[];
}

const EVERY_WINDOW = ["phone", "desktop"] as const;
const DIALOG = ".mantine-Modal-content";
const DROPDOWN = ".mantine-Popover-dropdown";
const OPTIONS = ".mantine-Select-dropdown";
const WORLD_KEYS = '[data-testid="world-keys"]';
/** The items of a list or a menu of the block editor's own, without those that cannot be chosen, which the keys and the pointer pass over. */
export const BLOCKLY_ITEMS: ItemsOf = {
  current: ".blocklyMenuItemHighlight",
  each: ".blocklyMenuItem:not(.blocklyMenuItemDisabled)",
};
/** The options of a select. */
const OPTION_ITEMS: ItemsOf = { current: "[data-combobox-selected]", each: "[role=option]" };

/** Every popup and overlay of the app, one entry for each place its source opens one and one for each a library draws over the page; `app/test/floating-sites.unit.test.ts` fails when a file opens one that is not here. */
export const POPUPS = {
  "a block's dropdown": {
    items: BLOCKLY_ITEMS,
    opening: "asked",
    selector: ".blocklyDropDownDiv",
    windows: EVERY_WINDOW,
  },
  "a block's menu": {
    items: BLOCKLY_ITEMS,
    opening: "asked",
    selector: ".blocklyContextMenu",
    windows: EVERY_WINDOW,
  },
  "a block's tooltip": { opening: "hover", selector: ".blocklyTooltipDiv", windows: EVERY_WINDOW },
  "a choice's options": {
    items: OPTION_ITEMS,
    opening: "asked",
    selector: OPTIONS,
    site: { file: "components/parameter-panel.tsx", opens: "<Select" },
    windows: EVERY_WINDOW,
  },
  "a landmark's options": {
    items: OPTION_ITEMS,
    opening: "asked",
    selector: OPTIONS,
    site: { file: "components/world-view/segment-navigator.tsx", opens: "<Select" },
    windows: EVERY_WINDOW,
  },
  "a line's error": {
    opening: "hover",
    selector: ".cm-tooltip:has(.cm-diagnostic)",
    windows: EVERY_WINDOW,
  },
  "a panel's move menu": {
    items: { current: ":focus", each: "[role=menuitem]" },
    opening: "asked",
    selector: ".mantine-Menu-dropdown",
    site: { file: "workbench/dock-tabs.tsx", opens: "<Menu" },
    // A phone shows one pane at a time and has no docks to move a panel between.
    windows: ["desktop"],
  },
  "a slider's label": {
    opening: "hover",
    selector: ".mantine-Slider-label",
    windows: EVERY_WINDOW,
  },
  "a toast": {
    opening: "unasked",
    selector: ".mantine-Notification-root",
    site: { file: "workbench/output-log.ts", opens: "notifications.show(" },
    windows: EVERY_WINDOW,
  },
  "an axis's options": {
    items: OPTION_ITEMS,
    opening: "asked",
    selector: OPTIONS,
    site: { file: "components/world-view/world-controls.tsx", opens: "<Select" },
    windows: EVERY_WINDOW,
  },
  "code completions": {
    items: { current: "[aria-selected]", each: "li[role=option]" },
    opening: "asked",
    selector: ".cm-tooltip-autocomplete",
    windows: EVERY_WINDOW,
  },
  "the axes and cut": {
    opening: "asked",
    selector: DROPDOWN,
    site: { file: "components/world-view/world-controls.tsx", opens: "<Popover" },
    // A wider window lays the same controls out in the Layers panel.
    windows: ["phone"],
  },
  "the block search": { opening: "asked", selector: ".blockly-ws-search", windows: EVERY_WINDOW },
  "the camera tools": {
    opening: "unasked",
    selector: '[role=toolbar][aria-label="Camera controls"]',
    windows: EVERY_WINDOW,
  },
  "the choice of a view": {
    opening: "asked",
    selector: DROPDOWN,
    site: { file: "document-editor/pane-editor.tsx", opens: "<Popover" },
    // It asks which of two views gives way to a third, so it needs an editor that holds two and not three.
    windows: ["wide"],
  },
  "the command palette": {
    items: { current: "[data-selected]", each: "[data-action]" },
    opening: "asked",
    selector: ".mantine-Spotlight-content",
    site: { file: "workbench/command-palette.tsx", opens: "<Spotlight" },
    windows: EVERY_WINDOW,
  },
  "the command palette, searched": {
    items: { current: "[data-selected]", each: "[data-action]" },
    opening: "asked",
    selector: ".mantine-Spotlight-content",
    windows: EVERY_WINDOW,
  },
  "the deletion of a model": {
    opening: "asked",
    selector: DIALOG,
    site: { file: "components/my-models-page.tsx", opens: "openConfirmModal(" },
    windows: EVERY_WINDOW,
  },
  "the events drawer": {
    opening: "asked",
    selector: ".mantine-Drawer-content",
    site: { file: "workbench/workbench.tsx", opens: "<Drawer" },
    // A wider window docks the events under the page.
    windows: ["phone"],
  },
  "the first model's hint": {
    opening: "unasked",
    selector: DROPDOWN,
    site: { file: "components/first-model-hint.tsx", opens: "<Popover" },
    // A phone gives the hint a place of its own above the blocks.
    windows: ["laptop", "desktop"],
  },
  "the keys of a box": {
    opening: "unasked",
    selector: WORLD_KEYS,
    windows: EVERY_WINDOW,
  },
  "the keys of a slice": {
    opening: "unasked",
    selector: WORLD_KEYS,
    windows: EVERY_WINDOW,
  },
  "the readout of a cell": {
    opening: "unasked",
    selector: ':has(> [data-testid="inspector-readout"])',
    windows: EVERY_WINDOW,
  },
  "the reset of the layout": {
    opening: "asked",
    selector: DIALOG,
    site: { file: "workbench/side-views.tsx", opens: "openConfirmModal(" },
    windows: EVERY_WINDOW,
  },
  "the shortcuts": {
    opening: "asked",
    selector: DIALOG,
    site: { file: "workbench/shortcuts-dialog.tsx", opens: "<Modal" },
    windows: EVERY_WINDOW,
  },
  "the skip link": {
    opening: "unasked",
    selector: 'a[href="#page"]',
    windows: EVERY_WINDOW,
  },
} as const satisfies Record<string, Popup>;

/** The name of a popup that opens under the pointer. */
export type HoverName = {
  [Name in keyof typeof POPUPS]: (typeof POPUPS)[Name]["opening"] extends "hover" ? Name : never;
}[keyof typeof POPUPS];
/** The name of any other popup. */
export type OpenedName = Exclude<keyof typeof POPUPS, HoverName>;
